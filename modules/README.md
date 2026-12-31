# Tack Room `/modules`

Drop declarative Tack Room module JSON files (`*.json`) into this folder and click **Rescan** in **Settings → Tack Room → Manage**.

Example format:

```json
{
  "id": "my-module",
  "name": "My Module",
  "version": "1.0.0",
  "description": "Short summary of what the module does.",
  "author": "Your Name",
  "source": "custom",
  "kind": "declarative",
  "engine": {
    "triggerTag": "my_tag",
    "promptHint": "Optional compact prompt instruction.",
    "commands": [{ "trigger": "*\\cmd", "description": "Optional command hint." }],
    "config": { "key": "value" }
  }
}
```

For safety and speed, `/modules` only scans top-level `.json` files (max 256 KB, up to 64 files) and never executes arbitrary JavaScript.
