import React, { useCallback, useRef } from "react";
import { useFadeOut } from "../hooks/useFadeOut.js";
import { useDismissable } from "./layerStack.js";

// Escape (or any request to close) goes through the content's close guard when it set one
// with `setCloseGuard`, e.g. to ask about unsaved changes; otherwise it just closes.
export default React.memo(function Popup({ PopupComponent, popupComponentProps = {}, closePopup, classes = "" }) {
    const guardRef = useRef(null);
    const setCloseGuard = useCallback((guard) => {
      guardRef.current = guard;
    }, []);
    const requestClose = useCallback(() => {
      if (guardRef.current) guardRef.current();
      else closePopup?.();
    }, [closePopup]);
    useDismissable(requestClose, !!PopupComponent);

    // The closing popup keeps the props it had while open.
    const propsRef = useRef(popupComponentProps);
    if (PopupComponent) propsRef.current = popupComponentProps;
    const [Shown, closing] = useFadeOut(PopupComponent);

    if (!Shown) return <></>;
    return (
      <div className={`ui-overlay${closing ? " closing" : ""} ${classes}`} style={{
        position: "fixed",
        top: 0,
        left: 0,
        width: "100%",
        height: "100%",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        backgroundColor: "rgba(0, 0, 0, 0.4)",
        zIndex: 1000
      }}>
        <Shown {...propsRef.current} onClose={closePopup} setCloseGuard={setCloseGuard} />
      </div>
    );
})
