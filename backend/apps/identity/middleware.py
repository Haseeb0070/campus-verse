import re

from django.contrib.auth import logout
from django.http import JsonResponse


class PausedCollegeMiddleware:
    """Signs out anyone whose college the platform owner has paused (on their next request).
    The mobile app's token sign-in is refused the same way in config.api.AppSessionAuth."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        from apps.administration.platform import is_paused_for

        user = getattr(request, "user", None)
        if user is not None and user.is_authenticated and is_paused_for(user):
            logout(request)
        return self.get_response(request)


class OwnEmailLockMiddleware:
    """People don't change their own sign-in email: only an admin does
    (apps.administration.people), and people ask for it with a correction request ("My email").
    allauth's headless API would let anyone add an address, verify it and make it their primary
    one (which rewrites User.email), so those calls are refused here. Listing addresses and
    resending a verification email still work."""

    PATH = re.compile(r"^/_allauth/(?:browser|app)/v1/account/email/?$")
    CHANGES = frozenset({"POST", "PATCH", "DELETE"})
    MESSAGE = "Only your campus's admins can change your email. Ask them from your profile."

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.method in self.CHANGES and self.PATH.match(request.path_info):
            return JsonResponse(
                {"status": 403,
                 "errors": [{"message": self.MESSAGE, "code": "email_change_not_allowed"}]},
                status=403,
            )
        return self.get_response(request)
