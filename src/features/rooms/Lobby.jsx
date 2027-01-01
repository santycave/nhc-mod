import { useState } from "react";
import { useLocation } from "react-router-dom";
import RoomList from "./RoomList";
import CreateRoom from "./CreateRoom";
import { useFadeOut } from "../../hooks/useFadeOut.js";
import { useDismissable } from "../../components/layerStack.js";

// The room list, with "Create room" as a modal over it (/CreateRoom).
export default function Lobby() {
  const creating = useLocation().pathname === "/CreateRoom";
  const [roomCreated, setRoomCreated] = useState(false);
  if (!creating && roomCreated) setRoomCreated(false);
  const inGame = creating && roomCreated;
  const [shown, closing] = useFadeOut(creating);
  useDismissable(() => window.history.back(), creating && !roomCreated);

  return (
    <>
      {!inGame && <RoomList />}
      {shown && (
        <div className={inGame ? undefined : `ui-overlay create-room-modal${closing ? " closing" : ""}`}>
          <CreateRoom onRoomCreated={() => setRoomCreated(true)} />
        </div>
      )}
    </>
  );
}
