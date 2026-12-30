import KitsLauncher from "../../features/kits/KitsLauncher.jsx";

export default function KitsContent({ roomRef }) {
  return (
    <div className="section selected">
      <KitsLauncher room={roomRef} />
    </div>
  );
}
