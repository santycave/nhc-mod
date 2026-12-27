import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isMutedRow } from '../playerChat.js';
import { accessDeniedText, accessLabel, canUseCommand, commandPermissions, completeCommand, matchCommands, readCommandInput } from '../chatCommands.js';

const noMutes = () => null;
const subscribeNothing = () => () => {};

const MIN_CHAT_HEIGHT = 33;
const MAX_CHAT_HEIGHT = 400;
const IME_COMMIT_GRACE_MS = 50;
// How far from the bottom (px) the log still counts as "at the bottom" and keeps following new rows.
const STICK_THRESHOLD_PX = 24;

export default React.memo(function ChatBox({
  session,
  onChatSubmit,
  chatInputRef,
  height,
  setPlayerField,
  roomRef,
  chat,
  getCommands, // optional: () => the chat commands (chatCommands.js listCommands), suggested while "/" is typed
  hud, // optional: how the HUD layout places it (hudLayout.js hudChatPlacement)
}) {
  // The HUD layout's size of the chat: screen px = this x the chat's own.
  const scaleRef = useRef(1);
  scaleRef.current = hud?.scale ?? 1;
  const [chatHeight, setChatHeight] = useState(height);
  const [isResizing, setIsResizing] = useState(false);
  const resizePointerRef = useRef(null);
  const chatContainerRef = useRef(null);
  const startYRef = useRef(0);
  const startHeightRef = useRef(0);
  const chatRef = useRef(chat);
  const setPlayerFieldRef = useRef(setPlayerField);
  const allRows = useSyncExternalStore(session.subscribe, session.getSnapshot);
  // Messages of players muted from the player menu are hidden (and shown again when unmuted).
  const mutes = useSyncExternalStore(session.mutes?.subscribe ?? subscribeNothing, session.mutes?.getSnapshot ?? noMutes);
  const chatRows = useMemo(
    () => (mutes?.size ? allRows.filter((row) => !isMutedRow(mutes, row)) : allRows),
    [allRows, mutes],
  );
  const logRef = useRef(null);
  // Whether the log follows new rows. Only the user scrolling up turns it off.
  const stickToBottomRef = useRef(true);
  const scrollToBottom = () => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  };
  const handleLogScroll = () => {
    const log = logRef.current;
    if (!log || log.clientHeight === 0) return;
    stickToBottomRef.current = log.scrollHeight - log.scrollTop - log.clientHeight <= STICK_THRESHOLD_PX;
  };
  // Stable React keys per row object. Index keys made React re-patch every row once the
  // log hit its 200-row cap (all indices shift by one per new message), causing jank in busy rooms.
  const rowKeysRef = useRef({ map: new WeakMap(), next: 0 });
  const rowKey = (row) => {
    const keys = rowKeysRef.current;
    let key = keys.map.get(row);
    if (key === undefined) {
      key = keys.next++;
      keys.map.set(row, key);
    }
    return key;
  };

  // The list over the input: players while the word at the cursor starts with "@" (by name) or
  // "#" (by id), and the chat commands while the text starts with "/". `suggest` is null or
  // { trigger, query, start }: query is what was typed after the trigger, at `start`. For "/",
  // `name` is the whole command word and `hint` is true once the cursor is past it: the list then
  // only shows how to use that command, and the keys do what they always do.
  const [suggest, setSuggest] = useState(null);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const suggestItemRefs = useRef([]);
  const isComposing = useRef(false);
  const lastCompositionEndAt = useRef(-Infinity);

  useEffect(() => {
    const input = chatInputRef.current;
    if (!input) return;

    const handleCompositionStart = () => {
      isComposing.current = true;
      input._imeBusy = true;
    };

    const handleCompositionEnd = () => {
      isComposing.current = false;
      lastCompositionEndAt.current = performance.now();
      input._imeBusy = false;
      input._imeCommitAt = lastCompositionEndAt.current;
    };

    input.addEventListener("compositionstart", handleCompositionStart);
    input.addEventListener("compositionend", handleCompositionEnd);

    return () => {
      input.removeEventListener("compositionstart", handleCompositionStart);
      input.removeEventListener("compositionend", handleCompositionEnd);
      delete input._imeBusy;
      delete input._imeCommitAt;
    };
  }, [chatInputRef]);

  useEffect(() => {
    chatRef.current = chat;
  }, [chat]);

  // Before paint, so a new row never shows up below the visible area for a frame.
  useLayoutEffect(() => {
    if (stickToBottomRef.current) scrollToBottom();
  }, [chatRows]);

  // Resizing the chat (or the window) changes the visible height without a scroll event.
  useEffect(() => {
    const log = logRef.current;
    if (!log) return undefined;
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current) scrollToBottom();
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setPlayerFieldRef.current = setPlayerField;
  }, [setPlayerField]);

  useEffect(() => {
    setChatHeight(height);
  }, [height]);

  useEffect(() => {
    if (!isResizing) return undefined;

    // Never taller than the screen (phones in landscape are ~400px high).
    const maxHeight = Math.max(MIN_CHAT_HEIGHT, Math.min(MAX_CHAT_HEIGHT, (window.innerHeight - 60) / scaleRef.current));
    const heightAt = (event) => Math.min(
      Math.max(startHeightRef.current + (startYRef.current - event.clientY) / scaleRef.current, MIN_CHAT_HEIGHT),
      maxHeight
    );
    let lastHeight = startHeightRef.current;

    const handlePointerMove = (event) => {
      if (event.pointerId !== resizePointerRef.current) return;
      lastHeight = heightAt(event);
      if (chatContainerRef.current) {
        chatContainerRef.current.style.height = `${lastHeight}px`;
      }
    };

    // pointercancel (the touch was taken over by the system) keeps the last height it reached.
    const handlePointerEnd = (event) => {
      if (event.pointerId !== resizePointerRef.current) return;
      const nextHeight = event.type === "pointerup" ? heightAt(event) : lastHeight;
      resizePointerRef.current = null;
      setChatHeight(nextHeight);
      setPlayerFieldRef.current("chat", { ...chatRef.current, height: nextHeight });
      setIsResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing]);

  useEffect(() => {
    if (!suggest) return;
    const el = suggestItemRefs.current[suggestIndex];
    if (el && el.scrollIntoView) {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [suggestIndex, suggest]);

  const closeSuggestions = () => {
    setSuggest(null);
    setSuggestIndex(0);
  };

  const updateSuggestions = (value, cursorPos) => {
    const textBeforeCursor = value.slice(0, cursorPos);
    const atIndex = textBeforeCursor.lastIndexOf("@");
    const hashIndex = textBeforeCursor.lastIndexOf("#");
    const triggerIndex = Math.max(atIndex, hashIndex);
    const query = textBeforeCursor.slice(triggerIndex + 1);

    if (triggerIndex !== -1 && !/\s/.test(query)) {
      setSuggest({ trigger: textBeforeCursor[triggerIndex], query, start: triggerIndex });
      setSuggestIndex(0);
      return;
    }

    const command = getCommands ? readCommandInput(value, cursorPos) : null;
    if (command) {
      setSuggest({ trigger: "/", query: command.query, start: 0, name: command.name, hint: !command.typingName });
      setSuggestIndex(0);
      return;
    }

    closeSuggestions();
  };

  const getFilteredPlayers = () => {
    const players = roomRef?.current?.players || [];
    const q = suggest.query.toLowerCase();

    if (suggest.trigger === "#") {
      return players.filter((p) => p && (p.id != null && String(p.id).toLowerCase().startsWith(q)) || p.name && p.name.toLowerCase().startsWith(q));
    }

    return players.filter((p) => p && p.name && p.name.toLowerCase().startsWith(q));
  };

  // The commands starting with what was typed, or (hint) only the one being written.
  const getFilteredCommands = () => {
    const commands = getCommands?.() ?? [];
    return suggest.hint ? commands.filter((c) => c.name === suggest.name) : matchCommands(commands, suggest.query);
  };

  const getSuggestions = () => {
    if (!suggest) return [];
    return suggest.trigger === "/" ? getFilteredCommands() : getFilteredPlayers();
  };

  const selectSuggestion = (selected) => {
    if (!selected || !suggest || !chatInputRef.current) return;

    const currentVal = chatInputRef.current.value;
    let newValue, newCursorPos;
    if (suggest.trigger === "/") {
      const maxLength = chatInputRef.current.maxLength > 0 ? chatInputRef.current.maxLength : Infinity;
      ({ value: newValue, cursor: newCursorPos } = completeCommand(currentVal, selected.name, maxLength));
    } else {
      const before = currentVal.slice(0, suggest.start);
      const after = currentVal.slice(suggest.start + 1 + suggest.query.length);

      let insertion = '';
      if (suggest.trigger === "#") {
        insertion = `#${selected.id} `;
      } else {
        insertion = `@${selected.name.replaceAll(' ', '_')} `;
      }

      newValue = `${before}${insertion}${after}`;
      newCursorPos = before.length + insertion.length;
    }

    chatInputRef.current.value = newValue;
    // A completed command goes on showing how to use it while its arguments are written.
    updateSuggestions(newValue, newCursorPos);

    setTimeout(() => {
      if (chatInputRef.current) {
        chatInputRef.current.focus();
        chatInputRef.current.setSelectionRange(newCursorPos, newCursorPos);
      }
    }, 0);
  };

  const handleInputChange = (e) => {
    updateSuggestions(e.target.value, e.target.selectionStart);
  };

  const inputKeyDown = (e) => {
    if (
      e.key === "Process" ||
      e.nativeEvent?.keyCode === 229 ||
      e.nativeEvent?.isComposing === true ||
      isComposing.current ||
      ((e.code === "Enter" || e.code === "NumpadEnter") &&
        performance.now() - lastCompositionEndAt.current < IME_COMMIT_GRACE_MS)
    ) {
      return;
    }

    // While the list shows, its keys stop here: the game (gameInput.js, on window) would otherwise
    // leave the chat on Tab, Enter and Escape.
    const suggestions = suggest && !suggest.hint ? getSuggestions() : [];
    if (suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSuggestIndex((i) => (i + 1) % suggestions.length);
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSuggestIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeSuggestions();
        return;
      }

      const selected = suggestions[Math.min(suggestIndex, suggestions.length - 1)];
      const isEnter = e.code === "Enter" || e.code === "NumpadEnter" || e.key === "Enter";
      // Enter on a command written in full sends it, as usual.
      const sendsCommand = isEnter && suggest.trigger === "/" && selected.name === suggest.name;
      if ((e.code === "Tab" || isEnter) && !sendsCommand) {
        e.preventDefault();
        e.stopPropagation();
        selectSuggestion(selected);
        return;
      }
    }

    // Android keyboards often leave e.code empty, so e.key is checked too.
    if (e.code === "Enter" || e.code === "NumpadEnter" || e.key === "Enter") {
      e.preventDefault();
      const value = chatInputRef.current ? chatInputRef.current.value : "";
      onChatSubmit(value);
      // Sending a message always brings the log back to the newest rows.
      stickToBottomRef.current = true;
      scrollToBottom();
      if (chatInputRef.current) chatInputRef.current.value = "";
      closeSuggestions();
    }
  };

  const resizeStart = (event) => {
    event.preventDefault();
    event.stopPropagation();

    // Start from the height on screen, which a max-height may have made smaller than the saved one.
    const currentHeight = chatContainerRef.current?.offsetHeight
      || (typeof chatHeight === "number" ? chatHeight : parseInt(chatHeight, 10) || MIN_CHAT_HEIGHT);

    // Keep receiving the pointer while the finger/mouse moves outside the handle.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    resizePointerRef.current = event.pointerId;
    startYRef.current = event.clientY;
    startHeightRef.current = currentHeight;
    setIsResizing(true);
    document.body.style.cursor = "n-resize";
    document.body.style.userSelect = "none";
  };

  const suggestions = getSuggestions();
  const showingCommands = suggest?.trigger === "/";
  // Commands the player can't use right now (host or admin only) are dimmed.
  const permissions = showingCommands ? commandPermissions(roomRef?.current) : null;
  suggestItemRefs.current = [];

  return (
    <div ref={chatContainerRef} className={`chatbox-view${isResizing ? " dragging" : ""}`} style={{ height: `${chatHeight}px`, ...hud?.style }}>
      <div tabIndex={-1} className="chatbox-view-contents" style={hud && hud.opacity !== 1 ? { opacity: hud.opacity } : undefined}>
        <div className={`autocompletebox${showingCommands ? " commands" : ""}`} data-hook="autocompletebox" hidden={suggestions.length === 0}>
          {showingCommands ? suggestions.map((c, idx) => {
            const usable = canUseCommand(c, permissions);
            return (
              <div
                key={c.name}
                ref={(el) => { suggestItemRefs.current[idx] = el; }}
                data-hook="autocomplete-item"
                className={`autocomplete-item command${suggest.hint ? " hint" : idx === suggestIndex ? " selected" : ""}${usable ? "" : " unavailable"}`}
                title={usable ? undefined : accessDeniedText(c)}
                onMouseDown={(ev) => ev.preventDefault()}
                onMouseEnter={() => { if (!suggest.hint) setSuggestIndex(idx); }}
                onClick={() => { if (!suggest.hint) selectSuggestion(c); }}
              >
                <span className="command-usage">{c.usage}</span>
                {c.access ? <span className="command-tag">{accessLabel(c)}</span> : null}
                {c.description ? <span className="command-description">{c.description}</span> : null}
              </div>
            );
          }) : suggestions.map((p, idx) => (
            <div
              key={p.name}
              ref={(el) => { suggestItemRefs.current[idx] = el; }}
              data-hook="autocomplete-item"
              className={`autocomplete-item${idx === suggestIndex ? " selected" : ""}`}
              onMouseDown={(ev) => ev.preventDefault()}
              onMouseEnter={() => setSuggestIndex(idx)}
              onClick={() => selectSuggestion(p)}
            >
              {suggest.trigger === "#" ? `(${p.id}) ${p.name}` : p.name}
            </div>
          ))}
        </div>
        <div data-hook="drag" className="drag" onPointerDown={resizeStart}></div>
        <div data-hook="log" className="log subtle-thin-scrollbar" ref={logRef} onScroll={handleLogScroll}>
          <div className="log-contents">
            {chatRows.map((row) => {
              const { type, className, content, color, font } = row;
              let e = {};
              if (type == 0 && className != null) e.className = className;
              else if (type == 1) {
                e.className = "announcement";
                if (color >= 0)
                  e.style = {
                    ...(e.style || {}),
                    color: window.API.Utils.numberToColor(color),
                  };
                switch (font) {
                  case 1:
                    e.style = { ...(e.style || {}), fontWeight: "bold" };
                    break;
                  case 2:
                    e.style = { ...(e.style || {}), fontStyle: "italic" };
                    break;
                  case 3:
                    e.style = { ...(e.style || {}), fontSize: "12px" };
                    break;
                  case 4:
                    e.style = {
                      ...(e.style || {}),
                      fontWeight: "bold",
                      fontSize: "12px",
                    };
                    break;
                  case 5:
                    e.style = {
                      ...(e.style || {}),
                      fontStyle: "italic",
                      fontSize: "12px",
                    };
                    break;
                }
              }
              return (
                <p key={rowKey(row)} className={e.className} style={e.style}>
                  {content}
                </p>
              );
            })}
          </div>
        </div>
        <div className="input">
          <input
            ref={chatInputRef}
            onChange={handleInputChange}
            onKeyDown={inputKeyDown}
            data-hook="input"
            type="text"
            maxLength={140}
            onFocus={(e) => {
              roomRef.current.setChatIndicatorActive(true);
              // The list hides while the chat is closed, and shows again for the text left in it.
              updateSuggestions(e.target.value, e.target.selectionStart);
            }}
            onBlur={() => {
              roomRef.current.setChatIndicatorActive(false);
              closeSuggestions();
            }}
          />
        </div>
      </div>
    </div>
  );
});
