import logging
import uuid
from dataclasses import dataclass

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Case, Count, IntegerField, Prefetch, Q, Value, When
from django.utils import timezone

from apps.academic.models import Section
from apps.core import realtime
from apps.core.files import check_upload, store_upload
from apps.enrollment.models import SectionEnrollment, TeacherAssignment
from apps.governance import audit
from apps.identity.models import RoleAssignment, User
from apps.identity.roles import coordinated_department_ids, is_institution_admin
from apps.scheduling.services import member_section_ids

from .models import ChatBlock, Conversation, ConversationMember, Message, MessageReaction

logger = logging.getLogger(__name__)

MAX_BODY = 4000
MAX_ATTACHMENTS = 4


@dataclass
class ConversationSummary:
    conversation: Conversation
    section: Section | None
    unread: int
    last_message: Message | None
    is_moderator: bool


def can_access(user, conversation: Conversation) -> bool:
    if not user.is_authenticated or conversation.institution_id != user.institution_id:
        return False
    if conversation.kind == Conversation.Kind.SECTION:
        return conversation.section_id in member_section_ids(user)
    return conversation.members.filter(user=user).exists()


def is_moderator(user, conversation: Conversation) -> bool:
    """Teachers moderate their sections' chats."""
    if conversation.kind != Conversation.Kind.SECTION:
        return False
    return TeacherAssignment.objects.filter(
        teacher=user, section_id=conversation.section_id
    ).exists()


def teacher_ids(conversation: Conversation) -> set[int]:
    if conversation.kind != Conversation.Kind.SECTION:
        return set()
    return set(
        TeacherAssignment.objects.filter(section_id=conversation.section_id).values_list(
            "teacher_id", flat=True
        )
    )


def get_conversation_for(user, conversation_id: int) -> Conversation:
    conversation = (
        Conversation.objects.select_related("section__offering__course")
        .filter(pk=conversation_id)
        .first()
    )
    # Same answer for "doesn't exist" and "not yours": never reveal that a chat exists.
    if conversation is None or not can_access(user, conversation):
        raise Conversation.DoesNotExist
    return conversation


def section_access_removed(user_ids, section_ids) -> None:
    """These people may have just lost these sections (dropped, unassigned, section closed):
    end the live subscription of anyone who no longer has access, instead of letting it run
    until their subscription token expires."""
    user_ids, section_ids = set(user_ids), set(section_ids)
    if not user_ids or not section_ids:
        return
    convs = Conversation.objects.filter(section_id__in=section_ids).only("pk", "section_id")
    for conv in convs:
        still = set(
            SectionEnrollment.objects.filter(
                section_id=conv.section_id,
                student_id__in=user_ids,
                status=SectionEnrollment.Status.ACTIVE,
                section__status=Section.Status.ACTIVE,
            ).values_list("student_id", flat=True)
        ) | set(
            TeacherAssignment.objects.filter(
                section_id=conv.section_id,
                teacher_id__in=user_ids,
                section__status=Section.Status.ACTIVE,
            ).values_list("teacher_id", flat=True)
        )
        gone = user_ids - still
        realtime.unsubscribe(gone, conv.channel)
        realtime.unsubscribe(gone, conv.typing_channel)


def ensure_section_conversations(user) -> None:
    sections = Section.objects.filter(
        pk__in=member_section_ids(user), conversation__isnull=True
    ).select_related("offering__course")
    for section in sections:
        Conversation.objects.get_or_create(
            section=section,
            defaults={
                "institution_id": section.institution_id,
                "kind": Conversation.Kind.SECTION,
                "title": f"{section.offering.course.code} · {section.code}",
            },
        )


def _section_joined_at(user) -> dict:
    """section id -> when this person joined it (enrolled, or was assigned to teach it)."""
    joined: dict = {}
    rows = list(
        SectionEnrollment.objects.filter(
            student=user, status=SectionEnrollment.Status.ACTIVE
        ).values_list("section_id", "created_at")
    ) + list(TeacherAssignment.objects.filter(teacher=user).values_list("section_id", "created_at"))
    for section_id, created_at in rows:
        if section_id not in joined or created_at < joined[section_id]:
            joined[section_id] = created_at
    return joined


def conversations_for(user) -> list[ConversationSummary]:
    if user.institution_id is None:
        return []
    ensure_section_conversations(user)
    conversations = list(
        Conversation.objects.filter(
            Q(kind=Conversation.Kind.SECTION, section_id__in=member_section_ids(user))
            | Q(members__user=user),
            institution_id=user.institution_id,
        )
        # A declined request disappears for the person who declined it.
        .exclude(Q(request_status=Conversation.Request.DECLINED) & ~Q(requested_by=user))
        .select_related("section__offering__course")
        .distinct()
    )
    mine = {
        conv_id: (read, hidden, cleared)
        for conv_id, read, hidden, cleared in ConversationMember.objects.filter(
            user=user, conversation__in=conversations
        ).values_list("conversation_id", "last_read_message_id", "hidden", "cleared_up_to")
    }
    read_marks = {conv_id: v[0] for conv_id, v in mine.items()}
    cleared = {conv_id: v[2] for conv_id, v in mine.items()}
    moderated = set(
        TeacherAssignment.objects.filter(teacher=user).values_list("section_id", flat=True)
    )
    joined = _section_joined_at(user)
    summaries = []
    for conv in conversations:
        last = (
            Message.objects.filter(conversation=conv, id__gt=cleared.get(conv.pk, 0))
            .select_related("sender")
            .order_by("-id")
            .first()
        )
        if conv.pk in mine and mine[conv.pk][1] and last is None:
            continue  # deleted for this person, and nothing new since
        unread_qs = Message.objects.filter(
            conversation=conv, id__gt=read_marks.get(conv.pk, 0), deleted_at__isnull=True
        )
        if conv.kind == Conversation.Kind.SECTION and conv.section_id in joined:
            # Someone who joins a class late starts at zero, not with its whole history unread.
            unread_qs = unread_qs.filter(created_at__gt=joined[conv.section_id])
        unread = unread_qs.exclude(sender=user).aggregate(n=Count("id"))["n"]
        summaries.append(
            ConversationSummary(
                conversation=conv,
                section=conv.section,
                unread=unread,
                last_message=last,
                is_moderator=conv.section_id in moderated,
            )
        )
    summaries.sort(
        key=lambda s: (s.conversation.last_message_at or s.conversation.created_at), reverse=True
    )
    return summaries


def _reactions() -> Prefetch:
    """Each message's reactions with who made them, in the order they were made."""
    return Prefetch(
        "reactions", queryset=MessageReaction.objects.select_related("user").order_by("id")
    )


def list_messages(conversation: Conversation, *, before_id: int | None = None, limit: int = 50,
                  after_id: int = 0):
    """Newest `limit` messages (older than `before_id` if given, newer than `after_id`: what a
    person who deleted the chat no longer sees), returned oldest first."""
    limit = max(1, min(limit, 100))
    qs = (
        Message.objects.filter(conversation=conversation, id__gt=after_id)
        .select_related("sender", "reply_to__sender")
        .prefetch_related(
            "attachments",
            "reply_to__attachments",
            _reactions(),
        )
    )
    if before_id:
        qs = qs.filter(id__lt=before_id)
    page = list(qs.order_by("-id")[: limit + 1])
    has_more = len(page) > limit
    return list(reversed(page[:limit])), has_more


def mark_read(user, conversation: Conversation, message_id: int) -> None:
    """Move this person's read position forward to `message_id`, which must be a message in this
    conversation (so it can never point past the newest one, or into another chat)."""
    if message_id <= 0:
        return
    if not Message.objects.filter(conversation=conversation, pk=message_id).exists():
        raise ValidationError("That message isn't in this conversation.")
    member, _ = ConversationMember.objects.get_or_create(
        conversation=conversation,
        user=user,
        defaults={"institution_id": conversation.institution_id},
    )
    if message_id > member.last_read_message_id:
        member.last_read_message_id = message_id
        member.save(update_fields=["last_read_message_id", "updated_at"])
        # "Seen" for the other person in a one-to-one chat, live, when both share it.
        other = other_member(user, conversation)
        if other is not None and receipts_shared(user, other, conversation):
            _publish(conversation.channel, {"type": "message.read", "user_id": user.pk,
                                            "message_id": message_id})


def receipts_shared(a, b, conversation: Conversation | None = None) -> bool:
    """ "Seen" works only when both people have it on: turning it off hides it both ways. A
    message request never shows it: the person asked doesn't reveal they've looked until they
    answer."""
    if conversation is not None and conversation.request_status != Conversation.Request.ACCEPTED:
        return False
    return bool(a.read_receipts and b.read_receipts)


def seen_up_to(user, conversation: Conversation) -> int | None:
    """In a one-to-one chat, the newest message the other person has read (0 for none yet), or
    None when "Seen" isn't shared: group chats, or either person turned it off."""
    other = other_member(user, conversation)
    if other is None or not receipts_shared(user, other, conversation):
        return None
    return conversation.members.filter(user=other).values_list(
        "last_read_message_id", flat=True).first() or 0


def _publish(channel: str, data: dict) -> None:
    """Deliver after commit. Delivery failure never loses the message: it's already stored,
    and clients catch up from the API."""

    def send():
        try:
            realtime.publish(channel, data)
        except Exception:  # noqa: BLE001 - delivery is best-effort by design
            logger.warning("Realtime publish to %s failed", channel, exc_info=True)

    transaction.on_commit(send)


def send_message(user, conversation: Conversation, *, body: str, client_id: uuid.UUID,
                 uploads=(), reply_to_id: int | None = None):
    from .serializers import message_payload  # avoid a cycle with the API schemas

    if not can_access(user, conversation):
        raise PermissionDenied("You're not in this conversation.")
    if conversation.kind == Conversation.Kind.DIRECT:
        other = (conversation.members.exclude(user=user).select_related("user").first())
        if other is not None and not other.user.is_active:
            raise ValidationError("This person's account is no longer active, so they can't "
                                  "get messages.")
        if other is not None:
            check_not_blocked(user, other.user)
    from apps.core.ratelimit import limit

    limit(user, "chat", per_minute=30)
    if uploads:
        limit(user, "upload", per_minute=10)
    body = (body or "").strip()
    uploads = list(uploads)
    if not body and not uploads:
        raise ValidationError("Write a message first.")
    if len(body) > MAX_BODY:
        raise ValidationError(f"Messages can be up to {MAX_BODY} characters.")
    if len(uploads) > MAX_ATTACHMENTS:
        raise ValidationError(f"Attach up to {MAX_ATTACHMENTS} files at a time.")
    for upload in uploads:  # the same checks as coursework: allow-list, real content, size
        check_upload(upload)
    reply_to = None
    if reply_to_id:
        # Only a message in this chat that this person can see (not one they cleared).
        reply_to = Message.objects.filter(
            pk=reply_to_id, conversation=conversation, deleted_at__isnull=True,
            id__gt=cleared_up_to(user, conversation),
        ).first()
        if reply_to is None:
            raise ValidationError("The message you're replying to isn't here any more.")

    existing = Message.objects.filter(
        conversation=conversation, sender=user, client_id=client_id
    ).first()
    if existing is not None:
        return existing, False

    try:
        with transaction.atomic():
            # Inside the transaction and under a row lock, so two parallel sends can't both
            # pass the "one message per request" count.
            check_request_allows_sending(user, conversation)
            message = Message.objects.create(
                institution_id=conversation.institution_id,
                conversation=conversation,
                sender=user,
                client_id=client_id,
                body=body,
                reply_to=reply_to,
            )
            if uploads:
                message.attachments.set([store_upload(user, u) for u in uploads])
            Conversation.objects.filter(pk=conversation.pk).update(
                last_message_at=message.created_at
            )
            mark_read(user, conversation, message.pk)
    except IntegrityError:
        # A concurrent retry with the same client_id won the race.
        winner = Message.objects.get(conversation=conversation, sender=user, client_id=client_id)
        return winner, False

    _publish(
        conversation.channel,
        {"type": "message.created", "message": message_payload(message, teacher_ids(conversation))},
    )
    if conversation.kind == Conversation.Kind.DIRECT:
        _notify_direct(user, conversation, message)
    return message, True


# One-to-one messages ---------------------------------------------------------------------------


def _shared_section_people(user) -> set[int]:
    sections = member_section_ids(user)
    people = set(
        SectionEnrollment.objects.filter(
            section_id__in=sections, status=SectionEnrollment.Status.ACTIVE
        ).values_list("student_id", flat=True)
    )
    people |= set(
        TeacherAssignment.objects.filter(section_id__in=sections).values_list(
            "teacher_id", flat=True
        )
    )
    return people - {user.pk}


def _department_ids(user) -> set[int]:
    """The departments someone belongs to: those of the courses they take or teach, and any
    department they hold a role in (coordinators and other department staff)."""
    ids = set(
        Section.objects.filter(pk__in=member_section_ids(user)).values_list(
            "offering__course__department_id", flat=True
        )
    )
    ids |= set(
        RoleAssignment.objects.filter(
            user=user, institution_id=user.institution_id, department__isnull=False
        ).values_list("department_id", flat=True)
    )
    return ids


def _department_staff(institution_id, department_ids) -> set[int]:
    if not department_ids:
        return set()
    return set(
        RoleAssignment.objects.filter(
            institution_id=institution_id, department_id__in=department_ids
        ).values_list("user_id", flat=True)
    )


def _admin_ids(institution_id) -> set[int]:
    return set(
        RoleAssignment.objects.filter(
            institution_id=institution_id, role=RoleAssignment.Role.INSTITUTION_ADMIN
        ).values_list("user_id", flat=True)
    )


def reachable_ids(user) -> set[int] | None:
    """Who this person may start a one-to-one chat with: students and teachers who share a
    section with them, staff of their department(s), and the institution's admins. Department
    staff reach the students and teachers of their departments in turn. None means anyone in
    the institution (admins)."""
    if user.institution_id is None:
        return set()
    if is_institution_admin(user):
        return None
    people = _shared_section_people(user)
    people |= _department_staff(user.institution_id, _department_ids(user))
    people |= _admin_ids(user.institution_id)
    coordinated = coordinated_department_ids(user)
    if coordinated:
        from apps.administration.reports import department_people

        people |= set(department_people(coordinated).values_list("pk", flat=True))
    return people - {user.pk}


def can_message(user, other) -> bool:
    """Academic messaging, not open social DMs (SRS 5.10): see `reachable_ids`."""
    if other is None or other.pk == user.pk or not other.is_active:
        return False
    if other.institution_id != user.institution_id or user.institution_id is None:
        return False
    allowed = reachable_ids(user)
    return allowed is None or other.pk in allowed


def contacts(user, q: str = "", limit: int = 50) -> list:
    """People you can start a conversation with, best matches first."""
    if user.institution_id is None:
        return []
    qs = User.objects.filter(institution_id=user.institution_id, is_active=True).exclude(pk=user.pk)
    allowed = reachable_ids(user)
    if allowed is not None:
        qs = qs.filter(pk__in=allowed)
    # Someone who blocked you isn't offered.
    qs = qs.exclude(pk__in=ChatBlock.objects.filter(blocked=user).values("blocker_id"))
    # Every word has to match somewhere, so "Muhammad Haseeb" finds first + last name.
    for word in (q or "").split()[:5]:
        qs = qs.filter(
            Q(first_name__icontains=word) | Q(last_name__icontains=word)
            | Q(preferred_name__icontains=word) | Q(email__icontains=word)
        )
    # Teachers and staff first, so they show before the list fills up with classmates.
    rank = Case(
        When(kind=User.Kind.TEACHER, then=Value(0)),
        When(kind=User.Kind.STAFF, then=Value(1)),
        default=Value(2),
        output_field=IntegerField(),
    )
    return list(qs.order_by(rank, "first_name", "last_name")[: max(1, min(limit, 50))])


def start_direct(user, other) -> Conversation:
    """Opens (or returns) the one-to-one chat with `other`. A new one starts as a message
    request from `user`. Reaching out to someone whose request is waiting for you, or whose
    request you declined, accepts it."""
    if other is not None and ChatBlock.objects.filter(blocker=other, blocked=user).exists():
        raise PermissionDenied("You can't message this person.")
    if not can_message(user, other):
        raise PermissionDenied(
            "You can only message people in your sections, your department's staff, or admins."
        )
    low, high = sorted((user.pk, other.pk))
    with transaction.atomic():
        conversation, created = Conversation.objects.get_or_create(
            direct_key=f"{low}:{high}",
            defaults={
                "institution_id": user.institution_id,
                "kind": Conversation.Kind.DIRECT,
                "request_status": Conversation.Request.PENDING,
                "requested_by": user,
            },
        )
        if created:
            for person in (user, other):
                ConversationMember.objects.create(
                    institution_id=user.institution_id, conversation=conversation, user=person
                )
        elif (
            conversation.request_status != Conversation.Request.ACCEPTED
            and conversation.requested_by_id != user.pk
        ):
            _set_request(conversation, Conversation.Request.ACCEPTED)
        # Reaching out again brings back a chat you deleted (with only what comes next).
        ConversationMember.objects.filter(conversation=conversation, user=user, hidden=True).update(
            hidden=False
        )
    return conversation


# Message requests ------------------------------------------------------------------------------

REQUEST_MESSAGES = 1  # how many messages a request may carry before it is accepted


def awaiting_my_answer(user, conversation: Conversation) -> bool:
    return (
        conversation.kind == Conversation.Kind.DIRECT
        and conversation.request_status == Conversation.Request.PENDING
        and conversation.requested_by_id not in (None, user.pk)
    )


def check_request_allows_sending(user, conversation: Conversation) -> None:
    """Until a request is accepted, only the person asking may write, and only a short opener.
    Call inside a transaction: the conversation row is locked until it commits."""
    if conversation.kind != Conversation.Kind.DIRECT:
        return
    # Lock the row (and read the latest request state, which may have just changed).
    locked = (
        Conversation.objects.select_for_update()
        .values("request_status", "requested_by_id")
        .get(pk=conversation.pk)
    )
    conversation.request_status = locked["request_status"]
    conversation.requested_by_id = locked["requested_by_id"]
    status = conversation.request_status
    if status == Conversation.Request.DECLINED:
        raise PermissionDenied("This message request was declined.")
    if status != Conversation.Request.PENDING:
        return
    if conversation.requested_by_id != user.pk:
        raise PermissionDenied("Accept the message request to reply.")
    sent = Message.objects.filter(conversation=conversation, sender=user).count()
    if sent >= REQUEST_MESSAGES:
        raise PermissionDenied("You can send more once they accept your message request.")


def _set_request(conversation: Conversation, status: str) -> None:
    conversation.request_status = status
    conversation.save(update_fields=["request_status", "updated_at"])
    _publish(conversation.channel, {"type": "request.updated", "status": status})


def answer_request(user, conversation: Conversation, *, accept: bool) -> Conversation:
    """The person a request was sent to accepts or declines it."""
    from apps.notifications.models import Notification
    from apps.notifications.services import notify

    if not can_access(user, conversation) or not awaiting_my_answer(user, conversation):
        raise PermissionDenied("There's no message request for you to answer here.")
    status = Conversation.Request.ACCEPTED if accept else Conversation.Request.DECLINED
    with transaction.atomic():
        _set_request(conversation, status)
        if accept and conversation.requested_by_id:
            notify(
                [conversation.requested_by_id], kind=Notification.Kind.DIRECT_MESSAGE,
                institution_id=conversation.institution_id,
                title=f"{user.get_full_name() or user.email} accepted your message request",
                body="You can message each other now.",
                link=f"/chat/{conversation.pk}", actor_id=user.pk,
                dedupe_key=f"dm-accepted:{conversation.pk}",
            )
    return conversation


def other_member(user, conversation: Conversation):
    if conversation.kind != Conversation.Kind.DIRECT:
        return None
    member = conversation.members.exclude(user=user).select_related("user").first()
    return member.user if member else None


def set_muted(user, conversation: Conversation, muted: bool) -> None:
    if not can_access(user, conversation):
        raise PermissionDenied("You're not in this conversation.")
    member, _ = ConversationMember.objects.get_or_create(
        conversation=conversation, user=user,
        defaults={"institution_id": conversation.institution_id},
    )
    member.muted = muted
    member.save(update_fields=["muted", "updated_at"])


def _notify_direct(sender, conversation: Conversation, message: Message) -> None:
    """Every new message pops up on the person's phone and in the app, but their notification
    list keeps one row per unread run of a chat, showing the latest message ("3 new messages
    from Ali"). Only the first message of a run can email. Muted chats never notify."""
    from apps.notifications.models import Notification
    from apps.notifications.services import notify, renotify

    preview = message.body or f"Sent {message.attachments.count()} file(s)"
    preview = preview if len(preview) <= 140 else preview[:139] + "…"
    name = sender.get_full_name() or sender.email
    request = conversation.request_status == Conversation.Request.PENDING
    link = f"/chat/{conversation.pk}"
    kind = Notification.Kind.DIRECT_MESSAGE
    thread = f"chat-{conversation.pk}"  # the phone stacks a chat's messages into one group
    for member in conversation.members.exclude(user=sender).filter(muted=False):
        key = f"dm:{conversation.pk}:{member.last_read_message_id}"
        created = notify(
            [member.user_id], kind=kind, institution_id=conversation.institution_id,
            title=f"Message request from {name}" if request else f"Message from {name}",
            body=preview, link=link, actor_id=sender.pk, dedupe_key=key, thread=thread,
        )
        if created:
            continue
        unread = (
            Message.objects.filter(conversation=conversation,
                                   pk__gt=member.last_read_message_id or 0,
                                   deleted_at__isnull=True)
            .exclude(sender_id=member.user_id)
            .count()
        )
        title = (
            f"Message request from {name}" if request
            else f"{unread} new messages from {name}" if unread > 1
            else f"Message from {name}"
        )
        renotify(member.user_id, dedupe_key=key, title=title, body=preview, link=link, kind=kind,
                 thread=thread)


def downloadable_attachment(user, file_id: int):
    """The file, if it's attached to a visible message in a chat this person is in."""
    message = (
        Message.objects.filter(attachments__id=file_id, deleted_at__isnull=True)
        .select_related("conversation").first()
    )
    if message is None or not can_access(user, message.conversation):
        return None
    return message.attachments.get(pk=file_id)


def react(user, message: Message, emoji: str | None) -> list[dict]:
    """Set (or, with None, clear) the person's reaction to a message, tell everyone in the
    conversation, and return the message's reactions."""
    from apps.core.ratelimit import limit

    from .serializers import reactions_payload

    conversation = message.conversation
    if not can_access(user, conversation):
        raise PermissionDenied("You're not in this conversation.")
    if message.deleted_at is not None:
        raise ValidationError("This message was deleted.")
    if (conversation.kind == Conversation.Kind.DIRECT
            and conversation.request_status != Conversation.Request.ACCEPTED):
        raise PermissionDenied("Reactions open once the message request is accepted.")
    other = other_member(user, conversation)
    if other is not None:
        check_not_blocked(user, other)
    if emoji is not None and emoji not in MessageReaction.EMOJIS:
        raise ValidationError("Pick one of the reactions offered.")
    limit(user, "react", per_minute=60)

    with transaction.atomic():
        if emoji is None:
            MessageReaction.objects.filter(message=message, user=user).delete()
        else:
            MessageReaction.objects.update_or_create(
                message=message, user=user,
                defaults={"emoji": emoji, "institution_id": message.institution_id},
            )
        fresh = (
            Message.objects.prefetch_related(
                _reactions()
            ).get(pk=message.pk)
        )
        reactions = reactions_payload(fresh)
        _publish(conversation.channel, {"type": "message.reactions", "id": message.pk,
                                        "reactions": reactions})
    return reactions


def delete_message(user, message: Message) -> Message:
    conversation = message.conversation
    if not can_access(user, conversation):
        raise PermissionDenied("You're not in this conversation.")
    own = message.sender_id == user.pk
    if not own and not is_moderator(user, conversation):
        raise PermissionDenied("You can only delete your own messages.")
    if message.deleted_at is None:
        message.deleted_at = timezone.now()
        message.deleted_by = user
        message.save(update_fields=["deleted_at", "deleted_by", "updated_at"])
        if not own:
            # Moderation is auditable; the message text itself is not copied into the log.
            audit.record(
                actor=user,
                action="chat.message_removed",
                target=message,
                changes={"conversation": conversation.pk, "sender": message.sender_id},
            )
        _publish(conversation.channel, {"type": "message.deleted", "id": message.pk})
        if conversation.kind == Conversation.Kind.DIRECT:
            # Its text was in the other person's notification: not any more.
            from apps.notifications.models import Notification

            Notification.objects.filter(
                actor_id=message.sender_id, link=f"/chat/{conversation.pk}",
                created_at__gte=message.created_at,
            ).update(body="Message deleted")
    return message


# Blocking and deleting one-to-one chats --------------------------------------------------------


def check_not_blocked(user, other) -> None:
    if ChatBlock.objects.filter(blocker=user, blocked=other).exists():
        raise PermissionDenied("You blocked this person. Unblock them to send a message.")
    if ChatBlock.objects.filter(blocker=other, blocked=user).exists():
        raise PermissionDenied("You can't message this person.")


def is_blocked_by(user, other) -> bool:
    """Whether `user` has blocked `other`."""
    return other is not None and ChatBlock.objects.filter(blocker=user, blocked=other).exists()


def set_blocked(user, conversation: Conversation, blocked: bool) -> None:
    """Block (or unblock) the other person in a one-to-one chat. Blocking a request you haven't
    answered also declines it."""
    if not can_access(user, conversation) or conversation.kind != Conversation.Kind.DIRECT:
        raise PermissionDenied("You can only block someone from a one-to-one chat.")
    other = other_member(user, conversation)
    if other is None:
        raise PermissionDenied("There's no one to block here.")
    if blocked:
        ChatBlock.objects.get_or_create(
            blocker=user, blocked=other, defaults={"institution_id": conversation.institution_id}
        )
        if awaiting_my_answer(user, conversation):
            _set_request(conversation, Conversation.Request.DECLINED)
    else:
        ChatBlock.objects.filter(blocker=user, blocked=other).delete()


def delete_for_me(user, conversation: Conversation) -> None:
    """WhatsApp's "Delete chat": the one-to-one chat leaves your list and its history is cleared
    for you. The other person keeps theirs. A new message brings the chat back, holding only
    what's new."""
    if not can_access(user, conversation) or conversation.kind != Conversation.Kind.DIRECT:
        raise PermissionDenied("Only one-to-one chats can be deleted.")
    newest = (
        Message.objects.filter(conversation=conversation).order_by("-id")
        .values_list("id", flat=True).first() or 0
    )
    member, _ = ConversationMember.objects.get_or_create(
        conversation=conversation, user=user,
        defaults={"institution_id": conversation.institution_id},
    )
    member.hidden = True
    member.cleared_up_to = newest
    member.last_read_message_id = max(member.last_read_message_id, newest)
    member.save(update_fields=["hidden", "cleared_up_to", "last_read_message_id", "updated_at"])
    if awaiting_my_answer(user, conversation):
        _set_request(conversation, Conversation.Request.DECLINED)


def cleared_up_to(user, conversation: Conversation) -> int:
    """In a one-to-one chat this person deleted, the newest message they no longer see."""
    if conversation.kind != Conversation.Kind.DIRECT:
        return 0
    return conversation.members.filter(user=user).values_list(
        "cleared_up_to", flat=True).first() or 0
