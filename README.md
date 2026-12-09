# Kimi Image Generation

A Kimi Code plugin that generates and edits images through the Kimi Code image service and saves them as local files.

## Contents

- `kimi.plugin.json`: plugin manifest. It declares the skill and the `image` MCP server, with a tool timeout long enough for slow generations.
- `skills/image-generation/SKILL.md`: instructions the agent follows to write descriptions, pick sizes and output paths, show results, and handle errors.
- `bin/kimi-image-generation.mjs`: entry point of the stdio MCP server. It has no dependencies beyond Node.js.
- `lib/`: the MCP server, argument checks, the image service client, and file saving.
- `locales/`: translated display text for the plugin manager.

## The `generate_image` tool

| Argument | Required | Description |
| --- | --- | --- |
| `description` | Yes | What the image should show, or how to change the reference images. |
| `output_path` | Yes | Absolute path of the file to create, ending in `.png`, `.jpg`, `.jpeg`, or `.webp`. |
| `size` | No | `WIDTHxHEIGHT`, default `1024x1024`. |
| `background` | No | `opaque` (default) or `transparent`. |
| `reference_images` | No | Up to 8 absolute file paths, public `http(s)` URLs, or base64 data URLs (`data:image/png`, `image/jpeg`, or `image/webp`). |

Requests without local reference images go to `POST <base URL>/images/generations` as JSON. Requests with local files go to `POST <base URL>/images/edits` as `multipart/form-data`, with the text fields before the `image` files. The base URL is `KIMI_CODE_BASE_URL`, which Kimi Code passes to plugin MCP servers, and defaults to `https://api.kimi.com/coding/v1`.

Before sending anything, the server checks the arguments against the service contract: the size rules, the background value, the output extension, and for reference images the count (8), the format (PNG, JPEG, or WebP by file signature; a data URL must also contain the type it declares), the size of each local file or data URL image (16 MiB after decoding), and the size of the whole request (under 100 MiB). Public URLs are checked by the service.

The response only carries a public image URL. The server downloads it without credentials, saves it to `output_path` with the extension of the actual format, and never overwrites an existing file: it picks a numbered name such as `image-2.png` instead. The tool result carries the saved path, the public URL, a note to leave any "AI生成" (AI-generated) label from the service in place unless the user asks to remove it, and the image itself, so the agent sees what was generated.

## Authentication

The server reads the OAuth access token that Kimi Code saved for the current environment in `$KIMI_CODE_HOME/credentials/`, using the same file name rules as Kimi Code: `kimi-code.json` for the default service, or `kimi-code-env-<hash>.json` when `KIMI_CODE_BASE_URL` or `KIMI_CODE_OAUTH_HOST` points elsewhere. It never refreshes the token itself. When the service answers 401, it reads the file again and retries once if Kimi Code has refreshed the token in the meantime; otherwise it asks the user to run `/login`.

Requests to the image service carry the same client headers as the other Kimi Code plugins: `X-Msh-Platform`, `X-Msh-Version`, `X-Msh-Device-Name`, `X-Msh-Device-Model`, `X-Msh-Os-Version`, `X-Msh-Device-Id` (read from `$KIMI_CODE_HOME/device_id`), and a new `X-Msh-Tool-Call-Id` for each call. The matching `KIMI_MSH_*` environment variables take precedence; without them the platform is `kimi_code_desktop` inside the desktop app and `kimi_code_cli` elsewhere, and the version is the plugin's own. The `User-Agent` always names the plugin. Error messages end with the request ID and tool call ID, so a failure can be matched with the service logs.

## Installation

Install the plugin from this repository, then reload:

```text
/plugins install https://github.com/wbxl2000/image-generation
/reload
```

To try local changes, clone the repository and install it by its absolute path instead. Kimi Code copies the plugin into `$KIMI_CODE_HOME/plugins/managed/`, so reinstall it after every change.
