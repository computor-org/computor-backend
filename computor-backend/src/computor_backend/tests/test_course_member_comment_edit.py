"""Editing a course member comment records when it was edited (issues#503).

The comments view shows when a comment was written and marks it "Edited"
when updated_at is later; nothing but an edit of the text may move it.
"""

from datetime import datetime, timezone
from uuid import UUID

import pytest
from sqlalchemy import Boolean, Integer, create_engine, text
from sqlalchemy.orm import Session

from computor_backend.business_logic import course_member_comments as comments
from computor_backend.model import Base
from computor_backend.model.course import CourseMember, CourseMemberComment
from computor_backend.permissions.principal import Principal


def uid(number):
    return str(UUID(int=number))


TUTOR_USER, STUDENT_USER = uid(1), uid(2)
COURSE, TUTOR_MEMBER, STUDENT_MEMBER, COMMENT = uid(11), uid(12), uid(13), uid(14)
WRITTEN = datetime(2026, 10, 18, 22, 19, 52, tzinfo=timezone.utc)


@pytest.fixture
def db(monkeypatch):
    # Plain columns only, without the PostgreSQL DDL; the ORM code under test
    # runs unchanged.
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        for name in ["user", "course_member", "course_member_comment"]:
            table = Base.metadata.tables[name]
            columns = ", ".join(
                f'"{c.name}" {"INTEGER" if isinstance(c.type, (Boolean, Integer)) else "TEXT"}'
                for c in table.columns
            )
            connection.execute(text(f'CREATE TABLE "{table.name}" ({columns})'))
        for user, name in [(TUTOR_USER, "Tutor"), (STUDENT_USER, "Student")]:
            connection.execute(
                text('INSERT INTO "user" (id, given_name, family_name, is_service) VALUES (:id, :name, :name, 0)'),
                {"id": user, "name": name},
            )
        for member, user, role in [
            (TUTOR_MEMBER, TUTOR_USER, "_tutor"),
            (STUDENT_MEMBER, STUDENT_USER, "_student"),
        ]:
            connection.execute(
                text(
                    "INSERT INTO course_member (id, user_id, course_id, course_role_id)"
                    " VALUES (:id, :user, :course, :role)"
                ),
                {"id": member, "user": user, "course": COURSE, "role": role},
            )

    # Course access is covered elsewhere; here every member is reachable and
    # the caller writes as the tutor.
    monkeypatch.setattr(
        comments, "check_course_permissions", lambda _p, _m, _r, session: session.query(CourseMember)
    )
    monkeypatch.setattr(
        comments,
        "get_current_transmitter",
        lambda session, _p, _cm: session.get(CourseMember, TUTOR_MEMBER),
    )

    with Session(engine) as session:
        session.add(
            CourseMemberComment(
                id=COMMENT,
                message="Needs help with loops.",
                transmitter_id=TUTOR_MEMBER,
                course_member_id=STUDENT_MEMBER,
                created_at=WRITTEN,
                updated_at=WRITTEN,
            )
        )
        session.commit()
        yield session
    engine.dispose()


def edit(db, message):
    result = comments.update_course_member_comment(
        COMMENT, message, Principal(user_id=TUTOR_USER), db
    )
    (comment,) = result
    return comment


def as_utc(value):
    # SQLite hands timestamps back without a zone.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def test_an_edit_moves_updated_at_and_keeps_created_at(db):
    before = datetime.now(timezone.utc)
    comment = edit(db, "Needs help with loops and ranges.")

    assert comment.message == "Needs help with loops and ranges."
    assert as_utc(comment.created_at) == WRITTEN
    assert as_utc(comment.updated_at) >= before


def test_saving_the_same_text_is_not_an_edit(db):
    # Surrounding whitespace is stripped before saving, so this is the same
    # text the comment already has.
    comment = edit(db, "  Needs help with loops.  ")

    assert as_utc(comment.updated_at) == WRITTEN
