# Architecture

```mermaid
flowchart LR
  Browser["Teacher, student or parent browser"]
  HTTP["Node.js HTTP server"]
  Store["Role-aware Store and learning rules"]
  SQLite[("Private SQLite database")]
  Bank["Original practice bank"]
  Browser -->|"Same origin, session cookie"| HTTP
  HTTP --> Store
  Store --> SQLite
  Bank --> Store
  HTTP -->|"Static HTML, CSS and JavaScript"| Browser
  Bank --> Browser
```

The browser uses vanilla JavaScript. `server-client.js` injects role-scoped state and adapts existing modules to the network API. The server reuses learning rules from `auth.js` and `season.js` in a VM context with a storage adapter. Treat the VM as a reuse mechanism and keep untrusted code out of its inputs.

| Table | Data |
| --- | --- |
| `kv` | Shared entity collections and per-user learning state |
| `credentials` | Salted password hashes and a compatibility column for older imports |
| `sessions` | Session token digests, owner IDs and expiry |
| `files` | Uploaded resources and metadata |
| `multiplication_games` | In-progress server-side practice rounds |

The server initializes the SQLite schema on first boot. SQLite WAL mode is enabled. Run one app process per data directory. The current authorization model assumes one teacher/owner per instance. Provision separate instances for separate owners. The demo has no external service dependency.

Static demo questions use stable task IDs mapped to courses. Generate new content from `data/bank.js` with original or cleared material. The old source used OGE/EGE-specific metadata in several modules. General courses work with the common task bank and homework flow. Exam-specific analytics and diagnostics still use fixed exam models.
