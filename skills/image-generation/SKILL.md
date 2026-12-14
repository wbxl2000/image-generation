---
name: image-generation
description: Use when the user asks to draw, create, generate, design, restyle, or edit an image, picture, diagram, mockup, icon, or other visual asset. Generates or edits images from a text description or reference images and saves them as local files, including architecture and flow diagrams, UI mockups and wireframes, app icons, logos and favicons, README banners and social previews, illustrations, sprites, and other project assets.
---

# Image generation

Create images with the `generate_image` tool of this plugin (`mcp__plugin-kimi-image-generation_image__generate_image`). Call the tool directly with JSON arguments; do not run scripts or call the image API yourself. The tool uses the user's Kimi Code login. If it reports that Kimi Code is not logged in, ask the user to run `/login` and stop.

## Workflow

1. **Write the description.** Turn the request into a specific `description`: subject, setting, composition and framing, style or medium, lighting, color palette, and mood. Quote any text that must appear in the image exactly. Keep the details the user asked for in their own words. When editing, say what to change and what must stay the same. For diagrams, follow [Diagrams](#diagrams).
2. **Choose the size.** Match the aspect ratio the user asked for or the intended use; otherwise keep the default `1024x1024`. See [Sizes](#sizes).
3. **Choose the background.** Use `transparent` only for assets that need it, such as icons, logos, stickers, and cut-outs, and save them as `.png`.
4. **Choose `output_path`.** Use the location the user asked for, or where the project expects the asset (for example `public/images/hero.png`). Otherwise save to `generated-images/<short-descriptive-name>.png` under the current working directory. Always pass an absolute path.
5. **Add reference images** when the user supplies or points to images to edit, restyle, or combine: up to 8, as absolute local paths or public URLs. To refine an earlier result, pass that result's public URL from the tool output and describe the change.
6. **Call the tool once and wait.** A generation usually takes 15-30 seconds and can take several minutes. Do not start another call for the same image because the first one seems slow.
7. **Check the result.** The tool result includes the generated image. Compare it with the request before replying; if it clearly misses something the user asked for, say so and offer to generate it again instead of regenerating on your own.
8. **Show the result.** Tell the user where the image was saved and embed it in your reply with the Markdown line the tool returns, so apps that render images display it. Keep the absolute path as returned, including any <> around paths with spaces or parentheses.

For several images or variations, make one call per image, each with its own `output_path`, and run up to 4 calls in parallel. Each generated image uses the user's Kimi Code plan quota, so generate only what the user asked for.

The image service may add an "AI生成" (AI-generated) label to a corner of the image. Leave it in place unless the user asks you to remove it: do not crop, cover, or retouch it away on your own, including when you resize or edit the file.

## Coding projects

Most requests come from inside a code repository. Use what the repository tells you before writing the description:

- **Match the project.** Open its existing logo, icons, and screenshots first, then its theme (CSS variables, Tailwind or design-token files), and name the palette, fonts, and style in the description so the new image fits.
- **Use real names.** Labels, screen names, and the product name should match the code and docs, quoted exactly.
- **Update an existing asset** by passing it as a reference image and describing the change.
- **Generating an image does not change code.** If the user wants the image used, update the references (Markdown, HTML, imports) as a separate edit and give the image meaningful alt text.

### Diagrams

Generated diagrams are pictures: the labels are drawn as pixels and cannot be edited later, and long or numerous labels may come out misspelled. When the user needs a diagram that the team will keep editing, suggest a Mermaid diagram in Markdown instead of or alongside the image.

For an architecture or flow diagram, read the code first and include only components and connections you can confirm. Keep it to about 12 boxes with labels of 1-4 words, and ask for a clean flat style on a white or light background at `2048x1152` or `1536x1024`.

### Project assets

| Asset | Size | Background | Notes |
| --- | --- | --- | --- |
| UI mockup or wireframe | `2048x1152` desktop, `1152x2048` mobile | Opaque | Describe the real sections, components, and sample content of the screen. |
| App icon, logo, favicon | `1024x1024` | Transparent PNG; opaque where a store requires it, as for iOS app icons | One bold, simple shape with few colors and no small text of your own (an "AI生成" label from the service does not count). Make smaller sizes from this file with tools the project already uses. |
| README banner or social preview | `2304x768` (3:1) or `1280x640` (2:1, the GitHub social preview size) | Opaque | Keep the project name as the only text you ask for (an "AI生成" label from the service does not count). |
| Docs illustration, empty state, onboarding art | `1536x1024` or `1024x1024` | Transparent | Reuse the same style wording across a set. |
| Game sprite, texture, placeholder art | `1024x1024` | Transparent for sprites | Generate one, then pass it as a reference image for the rest of the set so the style stays consistent. |

## Sizes

`size` is `WIDTHxHEIGHT` in pixels. Both sides must be multiples of 16 and at most 3840, the longer side at most 3 times the shorter, and the total between 655,360 and 8,294,400 pixels. Common choices:

| Shape | Sizes |
| --- | --- |
| Square, 1:1 | `1024x1024`, `2048x2048` |
| Landscape, 3:2 and 4:3 | `1536x1024`, `1600x1200` |
| Portrait, 2:3 and 3:4 | `1024x1536`, `1200x1600` |
| Widescreen, 16:9 | `2048x1152`, `3840x2160` |
| Vertical video, 9:16 | `1152x2048`, `2160x3840` |
| Banner, 3:1 | `2304x768` |

`1920x1080` is not valid because 1080 is not a multiple of 16; use `1920x1088` or `2048x1152`.

## Errors

- **Argument errors** are reported before anything is sent. Fix the argument and call again.
- **Rejected requests (HTTP 400)**, including content policy refusals, explain the reason. Tell the user and suggest a change instead of resending the same request.
- **Rate limits (HTTP 429)**: report which images succeeded and which were rejected, wait for running generations to finish, and retry the rejected ones once only if the user agrees. Never retry in a loop.
- **Timeouts and service errors (HTTP 5xx)**: tell the user and offer to try again. Do not retry automatically more than once.
- **"The image was generated, but it could not be saved locally"**: the image exists at the public URL in the message. Give the user that URL or download it; do not generate it again.

Report success only after the tool returns a saved path, and never invent an image, path, or URL.
