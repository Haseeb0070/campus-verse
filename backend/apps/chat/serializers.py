from .models import Message, MessageReaction


def initials(user) -> str:
    first = user.preferred_name or user.first_name
    letters = f"{first[:1]}{user.last_name[:1]}" or user.email[:1]
    return letters.upper()


def reactions_payload(message: Message) -> list[dict]:
    """A message's reactions, one entry per emoji in the picker's order: how many, and who (so a
    device can show its own as chosen, and names on a long press)."""
    groups: dict[str, list] = {}
    for r in message.reactions.all():
        groups.setdefault(r.emoji, []).append(r)
    order = {e: i for i, e in enumerate(MessageReaction.EMOJIS)}
    return [
        {
            "emoji": emoji,
            "count": len(rs),
            "user_ids": [r.user_id for r in rs],
            "names": [(r.user.preferred_name or r.user.first_name or r.user.email) for r in rs],
        }
        for emoji, rs in sorted(groups.items(), key=lambda kv: order.get(kv[0], 99))
    ]


def reply_payload(message: Message) -> dict | None:
    """The quoted message above a reply: who wrote it and the start of what they said."""
    quoted = message.reply_to
    if quoted is None:
        return None
    deleted = quoted.deleted_at is not None
    body = "" if deleted else quoted.body
    return {
        "id": quoted.pk,
        "sender_id": quoted.sender_id,
        "sender_name": quoted.sender.get_full_name() or quoted.sender.email,
        "body": body if len(body) <= 160 else body[:159] + "…",
        "deleted": deleted,
        "has_files": not deleted and quoted.attachments.exists(),
    }


def message_payload(message: Message, teachers: set[int], *, reactions: bool = True) -> dict:
    """The one shape a message has, in API responses and realtime events alike. A conversation
    list's preview leaves out reactions (`reactions=False`): it doesn't show them."""
    deleted = message.deleted_at is not None
    sender = message.sender
    return {
        "reactions": [] if deleted or not reactions else reactions_payload(message),
        "id": message.pk,
        "conversation_id": message.conversation_id,
        "client_id": str(message.client_id),
        "body": "" if deleted else message.body,
        "deleted": deleted,
        "created_at": message.created_at.isoformat(),
        "reply_to": None if deleted else reply_payload(message),
        "attachments": [] if deleted else [
            {"id": f.pk, "name": f.original_name, "size": f.size, "content_type": f.content_type}
            for f in message.attachments.all()
        ],
        "sender": {
            "id": sender.pk,
            "name": sender.get_full_name() or sender.email,
            "initials": initials(sender),
            "is_teacher": sender.pk in teachers,
        },
    }
