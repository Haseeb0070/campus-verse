from django.contrib.auth import logout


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
