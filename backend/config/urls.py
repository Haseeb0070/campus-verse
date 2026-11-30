from django.contrib import admin
from django.urls import include, path

from .admin_login import SecureAdminLoginForm
from .api import api

# The admin's own sign-in form, with the app's limits on wrong passwords and two-step sign-in
# (config/admin_login.py). It stays on the API's address, since the web app doesn't proxy it.
admin.site.login_form = SecureAdminLoginForm
admin.site.login_template = "admin/cv_login.html"

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", api.urls),
    path("accounts/", include("allauth.urls")),
    path("_allauth/", include("allauth.headless.urls")),
]
