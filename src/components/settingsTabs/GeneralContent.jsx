import SliderOption from "../SliderOption.jsx";
import Toggle from "../Toggle.jsx";
import { useSetting } from "../../hooks/useSetting.js";
import LanguageSelector from "./MiscComponents/LanguageSelector.jsx";
import { languageLoaders } from "../../utils/languageLoaders.js";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import { setLanguage, t, useT } from "../../i18n/index.js";

export default function GeneralContent({ setPlayerField }) {
  useT();
  const { profiles } = usePlayerData();
  const [animations, setAnimations] = useSetting("animations");
  const [animationSpeed, setAnimationSpeed] = useSetting("animationSpeed");

  const selectedLang = (lang) => {
    switch (lang) {
      case "gb": lang = "english"; break;
      case "pt": lang = "portuguese"; break;
      case "es": lang = "spanish"; break;
      case "tr": lang = "turkish"; break;
      default: lang = "english";
    }
    languageLoaders[lang]().then((module) => {
      const language = module.default;
      window.API.Language.current = new language(window.API);
      setPlayerField("language", lang);
      setLanguage(lang);
    });
  };

  return (
    <div className="section selected">
      <div className="settings-group-title">{t("Language")}</div>
      <LanguageSelector key={`language-${profiles.currentId}`} onSelect={selectedLang} />
      <div className="settings-group-title">{t("Interface")}</div>
      <Toggle
        title={t("Animations")}
        value={animations !== false}
        onChange={setAnimations}
        defaultValue={true}
      />
      {animations !== false && (
        <SliderOption
          key={`speed-${profiles.currentId}`}
          title={t("Animation speed")}
          min={0.25}
          max={3}
          step={0.25}
          value={animationSpeed ?? 1}
          defaultValue={1}
          onChange={setAnimationSpeed}
        />
      )}
    </div>
  );
}
