"""The look of an institution's CampusVerse: one built-in theme for the whole site, and the
landing page's guide (its name, its colours, whether it shows). The themes' colours live in the
web app (web/src/lib/theme.ts); here they are only names to choose from."""

import re

from django.conf import settings
from django.core.exceptions import ValidationError

#: Built-in themes, by key. Keep in step with THEMES in web/src/lib/theme.ts.
PRESETS = ("campus", "evergreen", "indus", "maroon", "olive", "teal", "slate", "custom")

#: The colours an admin sets for a custom theme, for light and for dark. Keep in step with
#: CUSTOM_KEYS in web/src/lib/theme.ts.
CUSTOM_KEYS = (
    "bg",  # page background
    "surface",  # cards and panels
    "fill",  # soft fills: inputs, chips, hovered rows
    "ink",  # text
    "accent",  # buttons
    "on_accent",  # text on buttons
    "accent_ink",  # links and highlighted text
    "active",  # the current page in the sidebar
    "field",  # the deep colour of hero cards and the landing page
    "side",  # the sidebar
)
MODES = ("light", "dark")

#: How round cards, buttons and fields are. Keep in step with CORNERS in web/src/lib/theme.ts.
CORNERS = ("round", "medium", "sharp")

DEFAULT_THEME = {
    "preset": "campus",
    "guide_enabled": True,
    "guide_name": "Verse",
    # Off: everyone sees the guide_name above. On: each person may give the guide their own name.
    "guide_rename": False,
    # Empty: the guide takes its colours from the theme.
    "guide_body": "",
    "guide_cap": "",
    "guide_tassel": "",
    # The guide inside the app, which answers questions once someone has signed in.
    "helper_enabled": True,
    # The look of cards across the site: a hairline border, a soft shadow, how round corners are.
    "card_borders": True,
    # The border in dark mode, set on its own: a line that suits light paper can be too loud
    # on dark.
    "card_borders_dark": True,
    "card_shadows": True,
    "corners": "round",
    # Only read when preset is "custom": {"light": {key: "#hex"}, "dark": {...}}.
    "custom": {},
}

_HEX = re.compile(r"^#[0-9a-f]{6}$")
_NAME = re.compile(r"^[\w .'\-]+$", re.UNICODE)


def theme_of(institution) -> dict:
    """The institution's theme, with every key present."""
    saved = getattr(institution, "theme", None) or {}
    out = {**DEFAULT_THEME, **{k: v for k, v in saved.items() if k in DEFAULT_THEME}}
    if "card_borders_dark" not in saved:
        # Saved before light and dark had their own switch: dark follows the one setting there was.
        out["card_borders_dark"] = out["card_borders"]
    if out["preset"] not in PRESETS:
        out["preset"] = DEFAULT_THEME["preset"]
    return out


def clean_theme(data: dict) -> dict:
    """Checks a theme an admin sends; raises ValidationError with a message they can act on."""
    out = dict(DEFAULT_THEME)
    preset = data.get("preset", out["preset"])
    if preset not in PRESETS:
        raise ValidationError("Choose one of the built-in themes.")
    out["preset"] = preset

    out["guide_enabled"] = bool(data.get("guide_enabled", True))
    out["helper_enabled"] = bool(data.get("helper_enabled", True))
    out["card_borders"] = bool(data.get("card_borders", True))
    out["card_borders_dark"] = bool(data.get("card_borders_dark", out["card_borders"]))
    out["card_shadows"] = bool(data.get("card_shadows", True))
    corners = data.get("corners", "round")
    if corners not in CORNERS:
        raise ValidationError("Choose round, medium or sharp corners.")
    out["corners"] = corners
    out["custom"] = _clean_custom(data.get("custom") or {}, required=preset == "custom")

    out["guide_rename"] = bool(data.get("guide_rename", False))
    out["guide_name"] = clean_guide_name(data.get("guide_name", ""))

    for key, label in (("guide_body", "body"), ("guide_cap", "cap"), ("guide_tassel", "tassel")):
        value = str(data.get(key, "") or "").strip().lower()
        if value and not _HEX.match(value):
            raise ValidationError(f"The guide's {label} colour must look like #b4532a.")
        out[key] = value
    return out


def clean_guide_name(value) -> str:
    """A name for the guide, tidied; raises ValidationError if it can't be used."""
    name = " ".join(str(value or "").split())
    if not name:
        raise ValidationError("Give the guide a name.")
    if len(name) > 24:
        raise ValidationError("Keep the guide's name to 24 characters or fewer.")
    if not _NAME.match(name):
        raise ValidationError(
            "Use letters, numbers, spaces, dots, dashes or apostrophes in the name."
        )
    return name


def guide_name_for(user, theme: dict) -> str:
    """What this person calls the guide: their own name for it when the institution allows
    that and they chose one, else the institution's."""
    own = getattr(user, "guide_name", "") if user is not None else ""
    return own if theme.get("guide_rename") and own else theme["guide_name"]


def public_institution(user=None):
    """Whose theme the public pages show: the signed-in person's institution, else the one named
    by CAMPUSVERSE_PUBLIC_INSTITUTION, else none (CampusVerse's own look: the site is shared by
    every college, so signed-out visitors don't get one college's colours)."""
    from .models import Institution

    if user is not None and getattr(user, "is_authenticated", False) and user.institution_id:
        return user.institution
    slug = getattr(settings, "CAMPUSVERSE_PUBLIC_INSTITUTION", "")
    qs = Institution.objects.filter(is_active=True)
    if slug:
        return qs.filter(slug=slug).first()
    return None


def _clean_custom(custom, *, required: bool) -> dict:
    """A custom theme's colours: every key for light and dark, each like #b4532a."""
    if not isinstance(custom, dict):
        raise ValidationError("Custom colours are missing.")
    if not custom and not required:
        return {}
    out = {}
    for mode in MODES:
        given = custom.get(mode)
        if not isinstance(given, dict):
            raise ValidationError(f"Set the {mode} colours of your theme.")
        out[mode] = {}
        for key in CUSTOM_KEYS:
            value = str(given.get(key, "") or "").strip().lower()
            if not _HEX.match(value):
                label = key.replace("_", " ")
                raise ValidationError(f"The {mode} {label} colour must look like #b4532a.")
            out[mode][key] = value
    return out
