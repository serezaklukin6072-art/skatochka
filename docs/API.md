# HTTP API

This API serves the bundled client. Compatibility across pre-release builds is provisional. JSON writes require a same-origin `Origin` header and `Content-Type: application/json`. Protected calls use the session cookie from login or initial setup.

| Method and path | Input or response |
| --- | --- |
| `GET /api/health` | Process status |
| `GET /api/config.js` | Browser configuration with branding, demo flag and default time zone |
| `GET /api/bootstrap.js` | JavaScript assignment containing the current session snapshot |
| `GET /api/state` | Role-scoped JSON snapshot |
| `POST /api/setup` | `{token,name,login,password}` on an empty instance |
| `POST /api/login` | `{login,password}`, returns account and snapshot |
| `POST /api/logout` | `{}`, revokes the session |
| `POST /api/rpc` | `{method,args}`, returns result and snapshot |
| `POST /api/storage` | `{key,value,expected}`, with JSON-encoded `value` and optional expected previous value |
| `POST /api/files` | `{name,type,base64}`, returns uploaded file metadata |
| `GET /api/files/:id` | Attachment bytes for authorized accounts |
| `POST /api/files/remove` | `{id}`, removes an unreferenced attachment owned by the caller |
| `GET /api/export` | Teacher-only JSON export with private account data and attachments |
| `POST /api/import` | Teacher-only compatible export. Use an empty isolated instance. |

RPC actions are listed in [Store](../server/store.cjs). The teacher can manage learners, guardians, groups and assignments. Students can record attempts, submit assigned work and use practice games. The server checks role, course access and assignment membership. `snapshot` is scoped to the current account. A compatible export is sensitive and is distinct from a full SQLite backup.

Errors return `{"error":"message"}`. Common statuses include 400 for failed validation, 401 when a protected request lacks a session, 403 for rejected requests and 429 after the login limit.
