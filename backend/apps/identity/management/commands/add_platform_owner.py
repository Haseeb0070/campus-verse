"""Adds a platform owner who belongs to no college: they sign in at /platform/sign-in and see
only the platform area. Run on the server:

    python manage.py add_platform_owner owner@example.com --first-name Sana

They get an email with a link to set their password; the link is also printed here, for when
email isn't set up. Nobody's address is kept in the code."""

from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Add a platform owner with no college (signs in to the platform area only)."

    def add_arguments(self, parser):
        parser.add_argument("email")
        parser.add_argument("--first-name", required=True)
        parser.add_argument("--last-name", default="")

    def handle(self, *args, **options):
        from apps.administration import platform
        from apps.administration.people import invite_link

        try:
            user = platform.add_owner(email=options["email"], first_name=options["first_name"],
                                      last_name=options["last_name"])
        except ValidationError as err:
            raise CommandError(err.messages[0]) from None
        self.stdout.write(self.style.SUCCESS(f"{user.email} is a platform owner."))
        self.stdout.write(f"Set the password here (works once): {invite_link(user)}")
