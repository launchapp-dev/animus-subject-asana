# animus-subject-asana

Asana task subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-asana --signature-policy strict
```

## Configuration

Required environment:

- `ASANA_ACCESS_TOKEN`
- `ASANA_PROJECT_GID`

Optional environment:

- `ASANA_BASE_URL` defaults to `https://app.asana.com/api/1.0`
- `ASANA_WORKSPACE_GID` is reserved for workspace-scoped extensions
- `ASANA_DEFAULT_TAGS` adds comma-separated tag gids to newly created tasks

## Subject Kind

This plugin serves `asana.task` subjects. Subject ids are shaped as:

```text
asana.task:1200123456789
```

Asana `completed=false` maps to Animus `ready`; `completed=true` maps to
Animus `done`. Label reads expose Asana tag names. Label writes use Asana tag
gids because the Asana API requires tag identifiers for add/remove operations.
