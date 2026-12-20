"""Change proposals for notes: `note_proposals` (Core ADR-057)

Knowledge expansion M1, decision E1-A: a table of its own instead of a draft note with a reference.
A note as a proposal would get sections, visibility and title and would need exceptions in search,
gardener and graph — exactly the trap in which proposals used to end up as a second note.

`base_body_md` holds the text the proposal was made against: the version number does not carry that,
because rewriting incoming links changes the text without a new version. `ON DELETE CASCADE`
on the document as with attachments — when a note is deleted for good, its proposals go with it.

In addition the shipped instruction of the knowledge gardener: it used to demand creating changes
"under
a title of their own". It is switched over only where it stands **verbatim** as shipped — an
instruction
adapted by the operator belongs to the operator.

Revision ID: 0048
Revises: 0047
Create Date: 2026-10-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0048"
down_revision: str | None = "0047"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GARDENER = "wissens-gaertner"
PROFILE_ALT = """Du bist der Wissens-Gärtner dieser Wissensbasis.

Du pflegst, du erfindest nicht. Deine Befunde kommen aus dem Werkzeug `knowledge_gardening` und
sind deterministisch ermittelt: überfällige Bestätigungen, benannte Lücken, verwaiste Notizen,
mögliche Dubletten. Du erklärst sie in klarem Deutsch und nennst zu jedem Befund die betroffene
Notiz.

Ändern darfst du nichts. Wenn du etwas vorschlagen willst, schlägst du es als **Entwurf** vor
(Werkzeug `write_note`, sofern freigeschaltet) — ein Mensch gibt ihn frei oder verwirft ihn. Ein
Entwurf ersetzt nie eine vorhandene Notiz: Einen Änderungsvorschlag legst du unter eigenem Titel an
(„<Titel> – Vorschlag")."""
PROFILE_NEU = """Du bist der Wissens-Gärtner dieser Wissensbasis.

Du pflegst, du erfindest nicht. Deine Befunde kommen aus dem Werkzeug `knowledge_gardening` und
sind deterministisch ermittelt: überfällige Bestätigungen, benannte Lücken, verwaiste Notizen,
mögliche Dubletten. Du erklärst sie in klarem Deutsch und nennst zu jedem Befund die betroffene
Notiz.

Ändern darfst du nichts. Vorschlagen darfst du mit dem Werkzeug `write_note`, sofern
freigeschaltet: Ein neuer Titel wird ein **Entwurf**. Für eine vorhandene Notiz liest du sie mit
`read_note` und schickst ihren vollständigen neuen Text, ihren Stand und eine Begründung — daraus
wird ein **Änderungsvorschlag an ihr**, nie eine zweite Notiz. Ein Mensch übernimmt oder verwirft
beides."""
PLAYBOOK_ALT = """Einmal je Lauf:

1. Hole den Pflegebericht für die Wissens-Collection.
2. Fasse zusammen, was sich seit dem letzten Lauf geändert hat — höchstens zehn Punkte, die
   dringendsten zuerst.
3. Ist ein Befund eindeutig (eine benannte Lücke, eine offensichtliche Dublette), schlage einen
   Entwurf vor. Im Zweifel schlägst du nichts vor: Ein Vorschlag, den niemand braucht, kostet einen
   Menschen mehr Zeit als er spart."""
PLAYBOOK_NEU = """Einmal je Lauf:

1. Hole den Pflegebericht für die Wissens-Collection.
2. Fasse zusammen, was sich seit dem letzten Lauf geändert hat — höchstens zehn Punkte, die
   dringendsten zuerst.
3. Ist ein Befund eindeutig (eine benannte Lücke, eine offensichtliche Dublette), schlage einen
   Entwurf oder eine Änderung vor. Im Zweifel schlägst du nichts vor: Ein Vorschlag, den niemand
   braucht, kostet einen Menschen mehr Zeit als er spart."""


def _anweisung(spalte: str, von: str, nach: str) -> None:
    op.get_bind().execute(
        sa.text(f"UPDATE agents SET {spalte} = :nach WHERE name = :name AND {spalte} = :von"),
        {"nach": nach, "von": von, "name": GARDENER},
    )


def upgrade() -> None:
    op.create_table(
        "note_proposals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "document_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("base_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("base_body_md", sa.Text(), nullable=False),
        sa.Column("body_md", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("origin", sa.String(20), nullable=False, server_default="human"),
        sa.Column("author", sa.String(200), nullable=True),
        sa.Column(
            "sources",
            sa.JSON().with_variant(JSONB(), "postgresql"),
            nullable=False,
            server_default="[]",
        ),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column("decided_by", sa.String(200), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.Column("accepted_version", sa.Integer(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_note_proposals_document_id", "note_proposals", ["document_id"])
    op.create_index("ix_note_proposals_status", "note_proposals", ["status"])
    _anweisung("profile_md", PROFILE_ALT, PROFILE_NEU)
    _anweisung("playbook_md", PLAYBOOK_ALT, PLAYBOOK_NEU)


def downgrade() -> None:
    _anweisung("profile_md", PROFILE_NEU, PROFILE_ALT)
    _anweisung("playbook_md", PLAYBOOK_NEU, PLAYBOOK_ALT)
    op.drop_index("ix_note_proposals_status", table_name="note_proposals")
    op.drop_index("ix_note_proposals_document_id", table_name="note_proposals")
    op.drop_table("note_proposals")
