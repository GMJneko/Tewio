---
name: custom-skill
description: Example built-in Tewio skill demonstrating the standard SKILL.md format.
---

# Custom Skill Example

Use this directory layout (`skills/<skill-name>/SKILL.md`) when bundling read-only
built-in skills with `@tewio/agent-runtime`.

## Guidelines

- Keep instructions concise, actionable, and self-contained.
- Users can override a built-in skill without touching the app bundle by placing a
  same-named skill in `~/.tewio/skills/<skill-name>/SKILL.md` or
  `<workspace>/.agents/skills/<skill-name>/SKILL.md`.
