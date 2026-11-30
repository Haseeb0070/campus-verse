"""The Django admin's own sign-in, held to the same rules as the app's sign-in.

The admin is served only on the API's own address (it isn't proxied through the web app), so it
keeps its own sign-in form. That form would otherwise skip two-step sign-in and the limits on
wrong passwords, so here it gets both:

- at most 5 attempts per account and 20 per address in 5 minutes;
- a person with two-step sign-in on must also give their authenticator code (or a recovery
  code), and the platform owner is expected to have it on.
"""

from django import forms
from django.contrib.admin.forms import AdminAuthenticationForm

from apps.core.ratelimit import TooMany, count_within
from apps.identity.adapters import client_ip

WINDOW = 5 * 60
TOO_MANY = "Too many attempts. Wait a few minutes and try again."


class SecureAdminLoginForm(AdminAuthenticationForm):
    code = forms.CharField(
        label="Two-step code", required=False, max_length=32,
        help_text="From your authenticator app, or a recovery code. Leave blank if you don't "
                  "use two-step sign-in.",
        widget=forms.TextInput(attrs={"autocomplete": "one-time-code", "inputmode": "numeric"}),
    )

    def clean(self):
        email = (self.cleaned_data.get("username") or "").strip().lower()
        ip = client_ip(self.request) if self.request is not None else None
        try:
            count_within(f"admin-login:ip:{ip}", allowed=20, seconds=WINDOW, message=TOO_MANY)
            if email:
                count_within(f"admin-login:user:{email}", allowed=5, seconds=WINDOW,
                             message=TOO_MANY)
        except TooMany as err:
            raise forms.ValidationError(str(err), code="too_many") from None
        cleaned = super().clean()  # checks the password and that the account is staff
        user = self.get_user()
        if user is not None and not _second_step_ok(user, self.cleaned_data.get("code") or ""):
            self.user_cache = None
            raise forms.ValidationError(
                "Enter the two-step code from your authenticator app (or a recovery code).",
                code="two_step")
        return cleaned


def _second_step_ok(user, code: str) -> bool:
    """True when the person doesn't use two-step sign-in, or gave a valid code for it."""
    from allauth.mfa.models import Authenticator
    from allauth.mfa.recovery_codes.internal.auth import RecoveryCodes
    from allauth.mfa.totp.internal.auth import TOTP

    authenticators = {a.type: a for a in Authenticator.objects.filter(user=user)}
    totp = authenticators.get(Authenticator.Type.TOTP)
    if totp is None:
        return True
    code = code.strip().replace(" ", "")
    if not code:
        return False
    if TOTP(totp).validate_code(code):
        return True
    recovery = authenticators.get(Authenticator.Type.RECOVERY_CODES)
    return bool(recovery and RecoveryCodes(recovery).validate_code(code))
