# `shared-tests/` — Cross-Language Contract Tests

Language-agnostic JSON test vectors describing exact game scenarios (`initialState` + `move` -> `expectedState` / `expectedError`).

Both the **TypeScript rules engine** (Jest) and the **Unity C# rules engine** (NUnit) execute every file in this folder so Online and Offline modes behave 100% identically.

