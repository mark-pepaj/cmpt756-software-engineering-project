# Repository Guidelines

## Project Structure

IDeX (Inter-organization Data Exchange) is a browser prototype for requesting and approving temporary data access. The frontend uses HTML, CSS, and vanilla JavaScript.

- `webpage/` contains the login entry point and account pages in `account/`, data request screens in `requests/`, and the approval screen in `approvals/`. Shared icons live in `webpage/requests/shared/icons/`.
- `design_diagrams/` contains workflow and architecture diagrams. Update an editable `.uxf` source and its corresponding PNG together when both exist.
- `latex_specifications_doc/main.tex` and `official_specification_document/specifications.tex` are separate LaTeX entry points. Edit the relevant source before regenerating its PDF.

## Local Development

- Set up `.env` as described in `README.md`, run `npm --prefix packages run migrate -- up` for any new migrations, then `npm --prefix packages start`. Open `http://127.0.0.1:8000/` and sign in; the home, request, approval, and manage account pages require sign-in.
- If you change a specification, run `latexmk -pdf main.tex` from `latex_specifications_doc/` or `latexmk -pdf specifications.tex` from `official_specification_document/`, then review the PDF.

## Coding Style

Match the indentation of the file you edit. The data request HTML, CSS, and JavaScript use four spaces. Follow the existing snake_case page filenames and `_style.css` suffix. Keep stylesheet and script references relative to the page, and update JavaScript selectors when changing HTML IDs.

## Testing

All test files live in `tests/`: unit tests in `tests/unit/` (`npm --prefix packages test`), Playwright browser tests in `tests/system/` (`npm --prefix packages run test:system`), and test data in `tests/fixtures/`. Browser tests need a throwaway test database, never the team database; see `README.md`. Also check changed pages in the browser: the console is clean and local styles, scripts, and icons load. For data request changes, exercise required-field validation, successful submission, and the discard dialog.

## Commits and Pull Requests

Recent commits use short, descriptive summaries of the affected feature or artifact. Follow that pattern with a subject such as `Update data request sequence diagram`. In a pull request, summarize the change, list the checks you ran, link the related issue if one exists, and include screenshots for visible UI changes.
