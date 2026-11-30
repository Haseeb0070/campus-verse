"""When an account is deactivated, cut off what it still receives outside a request: phone
pushes (forget its phones) and live Centrifugo connections (close them now, not when the token
expires)."""

from django.conf import settings
from django.db.models.signals import post_save
from django.dispatch import receiver

from apps.core import realtime

from .models import PushDevice


@receiver(post_save, sender=settings.AUTH_USER_MODEL)
def user_deactivated(sender, instance, created, **kwargs):
    if instance.is_active:
        return
    PushDevice.objects.filter(user_id=instance.pk).delete()
    if not created:
        realtime.disconnect(instance.pk)
