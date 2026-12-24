# TexOwl MCP

Lets Claude work in [TexOwl](https://github.com/MatilyLabs/TexOwl), the offline LaTeX editor. Claude can open your projects, edit the LaTeX, compile it, look at the PDF pages and use the version history.

Unofficial: not made or endorsed by the TexOwl authors.

## Install in Claude Desktop

1. Build `texowl-mcp.mcpb` (see [Development](#development)), or use a copy you already have.
2. Double-click it, or drag it into **Settings → Extensions** in Claude Desktop, and click **Install**.
3. Open TexOwl. It has to be running while Claude uses it.

You do not need to install Node.js to use the extension.

### Other MCP clients

With Node.js 22 or newer, run `npm install && npm run build`, then add:

```json
{
  "mcpServers": {
    "texowl": { "command": "node", "args": ["/full/path/to/texowl-mcp/dist/index.js"] }
  }
}
```

## Tools

| Tool | What it does |
| --- | --- |
| `texowl_status` | Check that TexOwl and LaTeX are ready |
| `list_projects`, `get_project` | See projects, settings and files |
| `create_project`, `update_project` | Start from a template; change name, compiler or main document |
| `read_file`, `search_project` | Read and search the source |
| `write_file`, `edit_file` | Create files, replace text |
| `move_file`, `delete_file` | Rename, move, delete |
| `add_figure` | Copy an image, PDF or EPS from this computer into a project |
| `compile` | Build the PDF; returns errors with file and line |
| `view_pdf`, `read_pdf_text` | Look at pages as images, or read their text |
| `export_pdf` | Save a copy of the PDF |
| `list_history`, `show_changes`, `save_version`, `restore_version` | Use TexOwl's version history |

Deleting whole projects, pushing to GitHub, cloud sync and installing LaTeX packages are left out on purpose. Do those in TexOwl.

## Good to know

- **Reopen a file after Claude changes it.** TexOwl does not refresh a file that is already open in its editor. If you type in it first, TexOwl asks which version to keep.
- **Out-of-date saves are refused.** If a file changed after Claude read it, the save fails instead of replacing your work.
- **Deleted files can be restored.** TexOwl saves a version before it deletes a file.
- **TexOwl's API is internal.** The extension uses the local server inside the app (`127.0.0.1:18741`), which has no documented interface. A TexOwl update could break it. Tested with TexOwl 1.0.4.
- **The port can differ.** If another program holds 18741 when TexOwl starts, TexOwl picks a random port. Close the other program and restart TexOwl.

## Development

```sh
npm install
npm run pack      # writes build/texowl-mcp.mcpb
```

The tests run against a real TexOwl backend, and need LaTeX with `latexmk`:

```sh
git clone https://github.com/MatilyLabs/TexOwl
(cd TexOwl/backend && npm ci)
TEXOWL_SOURCE=$PWD/TexOwl npm test
```

## License

[MIT](LICENSE). See [THIRD_PARTY.md](THIRD_PARTY.md) for bundled software.
