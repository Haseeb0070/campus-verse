"""How a college numbers its students, and the labels and order that follow from it.

Every student's official number is `User.external_id` (unique at the college). Affiliated
colleges also give a class roll number (`User.college_roll`), which sets the class list's order.
A college with one roll number (a university) never sees the class roll: it is left out of
screens, files and imports, and kept as it was in case the college switches back.
"""

import re

from .models import Institution

_CHUNKS = re.compile(r"(\d+)")


def one_number(institution: Institution | None) -> bool:
    return institution is not None and \
        institution.roll_numbers == Institution.RollNumbers.ONE


def id_label(institution: Institution | None) -> str:
    """What the official number is called, as a column or field name."""
    return "Roll number" if one_number(institution) else "University roll"


def headers(institution: Institution | None) -> list[str]:
    """The roll number columns of a class list or register."""
    return ["Roll no."] if one_number(institution) else ["College roll", "University roll"]


def values(institution: Institution | None, student) -> list[str]:
    if one_number(institution):
        return [student.external_id]
    return [student.college_roll, student.external_id]


def class_roll(institution: Institution | None, student) -> str:
    """The class roll as clients see it: blank at a college with one roll number."""
    return "" if one_number(institution) else student.college_roll


def natural(text: str) -> tuple:
    """Numbers inside the text compare as numbers: 9 before 10, BSCS-F23-9 before BSCS-F23-10."""
    return tuple((0, int(part), "") if part.isdigit() else (1, 0, part.lower())
                 for part in _CHUNKS.split(text) if part)


def sort_key(institution: Institution | None, student) -> tuple:
    """Class roll order, then roll number order for anyone without one (or at a college that
    has only one number), then names."""
    roll = class_roll(institution, student)
    if roll:
        return (0, natural(roll), "")
    if student.external_id:
        return (1, natural(student.external_id), "")
    return (2, (), (student.get_full_name() or student.email).lower())
