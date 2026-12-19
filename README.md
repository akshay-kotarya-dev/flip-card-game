# FLIP — Online & Offline Multiplayer Card Game

A free, kid-friendly 2–4 player shedding card game playable **Solo vs Bots**, **Online with Friends**, and **Offline phone-to-phone with zero internet** (trains, cars, rooms).

## Repository Structure

```text
Flip/
├── server/          # Node.js + TypeScript rules engine & authoritative WebSocket server
├── shared-tests/    # Language-agnostic JSON rule test cases (run by both TypeScript & C#)
├── unity-app/       # Unity (C#) mobile client for Android (Level 3+)
├── docs/            # Architecture decisions & interview design notes
└── .github/         # GitHub Actions CI workflows
```

## Architecture at a Glance

- **One authoritative referee per game:** The Node.js server online; the host phone offline.
- **Pure deterministic rules engine:** `(state, move) -> newState` with a seeded PRNG (`Mulberry32`) and shared JSON contract tests guaranteeing identical rules across TypeScript and C#.
- **Real-time transport:** WebSockets (`ws`) online; Google Nearby Connections (Android) offline—both speaking the same JSON message protocol.

## Build Roadmap

- **Level 0:** Repo setup, TypeScript + Jest, GitHub Actions CI
- **Level 1:** Pure TypeScript rules engine + 2v2 Team Mode + 100k bot simulation
- **Level 2:** Authoritative online server (WebSockets, Redis, PostgreSQL, reconnect)
- **Level 3:** Unity app (2.5D table, DOTween animations, C# rules, Solo + Online APK)
- **Level 4:** Offline party mode (Android Nearby Connections, one-tap picture join)
- **Level 5:** Production deployment, WSS/TLS, Prometheus + Grafana, load testing
- **Level 6:** Signed Android APK/AAB & Google Play release
- **Level 7 (v1.1):** Mixed Android/iOS BLE, Kafka + Java Spring Boot leaderboard

