import { useLayoutEffect, useMemo, useRef, useState } from "react";
import ConfirmDialog from "../../../components/ConfirmDialog.jsx";
import { countLines, indentSelection, lineAndColumn, unindentSelection } from "../../../themes/customCss.js";
import { downloadFile } from "../../../utils/downloadFile.js";
import { MAX_SCRIPT_BYTES, scriptSize } from "./createRoomSettings.js";
import { SCRIPT_FILE_NAME, SCRIPT_TEMPLATE } from "./headlessScript.js";
import { t, useT } from "../../../i18n/index.js";

const toKB = (bytes) => Math.round((bytes / 1024) * 10) / 10;

// The part of before that after replaced: { from, to, text }.
function changedRange(before, after) {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  let end = 0;
  while (end < before.length - from && end < after.length - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { from, to: before.length - end, text: after.slice(from, after.length - end) };
}

// The side panel of Create room in script mode: a code editor for the room's Headless API script
// (Tab indents, Shift+Tab unindents), with import, export and an example to start from.
// error: { message, line } of the last attempt to start it, shown under the editor.
export default function ScriptPanel({ code, onChange, error }) {
  useT();
  const textareaRef = useRef(null);
  const gutterRef = useRef(null);
  const pendingSelectionRef = useRef(null);
  const [cursor, setCursor] = useState(0);
  const [message, setMessage] = useState(null); // { error, text }
  const [confirmTemplate, setConfirmTemplate] = useState(false);

  const lines = countLines(code);
  const lineNumbers = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join("\n"), [lines]);
  const position = lineAndColumn(code, Math.min(cursor, code.length));
  const size = scriptSize(code);
  const tooLarge = size > MAX_SCRIPT_BYTES;

  // A selection to restore after an edit the browser could not do itself (see applyEdit).
  useLayoutEffect(() => {
    const selection = pendingSelectionRef.current;
    if (!selection || !textareaRef.current) return;
    pendingSelectionRef.current = null;
    textareaRef.current.setSelectionRange(selection[0], selection[1]);
  }, [code]);

  // Applies an indentation edit through the browser, so Ctrl+Z can undo it; falls back to setting
  // the text when the browser cannot.
  const applyEdit = (textarea, edit) => {
    const { from, to, text } = changedRange(textarea.value, edit.value);
    textarea.setSelectionRange(from, to);
    let inserted = false;
    try {
      inserted = document.execCommand("insertText", false, text);
    } catch {
      inserted = false;
    }
    if (inserted && textarea.value === edit.value) {
      textarea.setSelectionRange(edit.start, edit.end);
    } else {
      pendingSelectionRef.current = [edit.start, edit.end];
      onChange(edit.value);
    }
    setCursor(edit.start);
  };

  const handleKeyDown = (e) => {
    e.stopPropagation(); // Enter makes a new line here, it does not create the room
    if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const { value, selectionStart, selectionEnd } = e.currentTarget;
    applyEdit(e.currentTarget, e.shiftKey
      ? unindentSelection(value, selectionStart, selectionEnd)
      : indentSelection(value, selectionStart, selectionEnd));
  };

  const goToLine = (line) => {
    const textarea = textareaRef.current;
    if (!textarea || !line) return;
    let start = 0;
    for (let i = 1; i < line && start !== -1; i++) start = code.indexOf("\n", start) + 1 || -1;
    if (start < 0) return;
    const end = code.indexOf("\n", start);
    textarea.focus();
    textarea.setSelectionRange(start, end === -1 ? code.length : end);
    setCursor(start);
  };

  const handleImport = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same file can be imported again
    if (!file) return;
    if (file.size > MAX_SCRIPT_BYTES) {
      setMessage({ error: true, text: t("This file is too large: a room script can be up to {max} KB.", { max: toKB(MAX_SCRIPT_BYTES) }) });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      onChange(String(reader.result ?? ""));
      setMessage({ error: false, text: t("Imported \"{name}\".", { name: file.name }) });
    };
    reader.onerror = () => setMessage({ error: true, text: t("Could not read {name}.", { name: file.name }) });
    reader.readAsText(file);
  };

  const loadTemplate = () => {
    setConfirmTemplate(false);
    onChange(SCRIPT_TEMPLATE);
    setMessage(null);
  };

  return (
    <div className="create-room-script">
      <h2>{t("Room script")}</h2>
      <p className="create-room-hint">
        {t("A HaxBall Headless API script: it calls HBInit({ ... }) and uses the room it gets. Its settings replace the form's; you keep your own player in the room.")}
      </p>
      <p className="create-room-error">
        {t("Scripts run with full access to your computer (not in a sandbox like haxball.com's): only use the ones you wrote or trust.")}
      </p>
      <div className="create-room-script-editor">
        <pre ref={gutterRef} className="create-room-script-gutter" aria-hidden="true">{lineNumbers}</pre>
        <textarea
          ref={textareaRef}
          value={code}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          placeholder={t("// Your script here, or press Example")}
          onChange={(e) => {
            onChange(e.target.value);
            setCursor(e.target.selectionStart);
          }}
          onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
          onKeyDown={handleKeyDown}
          onScroll={(e) => {
            if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
        />
      </div>
      <div className="create-room-script-status">
        <span>{t("Line {line}, column {column}", position)}</span>
        <span>{t("Lines: {lines}", { lines })}</span>
        <span className={tooLarge ? "create-room-error" : undefined}>
          {t("Size: {size} KB of {max} KB", { size: toKB(size), max: toKB(MAX_SCRIPT_BYTES) })}
        </span>
      </div>
      {error && (
        <p className="create-room-error">
          {error.message}
          {error.line ? (
            <> <a onClick={() => goToLine(error.line)}>{t("Go to line {line}", { line: error.line })}</a></>
          ) : null}
        </p>
      )}
      {message && <p className={message.error ? "create-room-error" : "create-room-hint"}>{message.text}</p>}
      <div className="create-room-script-buttons">
        <div className="file-btn">
          <label htmlFor="create-room-script-file">{t("Import .js")}</label>
          <input id="create-room-script-file" type="file" accept=".js,text/javascript,application/javascript" onChange={handleImport} />
        </div>
        <button type="button" onClick={() => downloadFile(SCRIPT_FILE_NAME, "text/javascript", code)} disabled={!code}>{t("Export .js")}</button>
        <button type="button" onClick={() => (code.trim() ? setConfirmTemplate(true) : loadTemplate())}>{t("Example")}</button>
      </div>
      {confirmTemplate && (
        <ConfirmDialog
          title={t("Replace the script?")}
          message={t("The editor gets the example script instead of yours. Export yours first to keep a copy.")}
          onDismiss={() => setConfirmTemplate(false)}
          buttons={[
            { label: t("Replace"), onClick: loadTemplate, className: "confirm-danger" },
            { label: t("Cancel"), onClick: () => setConfirmTemplate(false) },
          ]}
        />
      )}
    </div>
  );
}
