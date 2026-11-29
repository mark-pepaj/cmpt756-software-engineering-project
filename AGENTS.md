# Repository Guidelines

## Project Structure

IDeX (Inter-organization Data Exchange) is a browser prototype for requesting and approving temporary data access. The frontend uses HTML, CSS, and vanilla JavaScript.

- `webpage/` contains the login entry point (`index.html`), account pages, and data request and approval screens. Shared icons live in `webpage/assets/`.
- `design_diagrams/` contains workflow and architecture diagrams. Update an editable `.uxf` source and its corresponding PNG together when both exist.
- `latex_specifications_doc/main.tex` and `official_specification_document/specifications.tex` are separate LaTeX entry points. Edit the relevant source before regenerating its PDF.

## Local Development

- Run `python3 -m http.server 8000 --bind 127.0.0.1 --directory webpage` from the repository root. Open `http://localhost:8000/` for login or `http://localhost:8000/data_request_submission.html` to exercise the mocked request flow.
- If you change a specification, run `latexmk -pdf main.tex` from `latex_specifications_doc/` or `latexmk -pdf specifications.tex` from `official_specification_document/`, then review the PDF.

## Coding Style

Match the indentation of the file you edit. The data request HTML, CSS, and JavaScript use four spaces. Follow the existing snake_case page filenames and `_style.css` suffix. Keep stylesheet and script references relative to the page, and update JavaScript selectors when changing HTML IDs.

## Testing

This repository uses manual browser verification. Check the browser console and confirm that changed pages load their local styles, scripts, and icons. For data request changes, exercise required-field validation, successful submission, simulated failure, and the discard dialog using sample data.

## Commits and Pull Requests

Recent commits use short, descriptive summaries of the affected feature or artifact. Follow that pattern with a subject such as `Update data request sequence diagram`. In a pull request, summarize the change, list the checks you ran, link the related issue if one exists, and include screenshots for visible UI changes.
