import LanguageSelector from "./MiscComponents/LanguageSelector.jsx";
import { languageLoaders } from "../../utils/languageLoaders.js";
import { usePlayerData } from "../../hooks/usePlayerData.jsx";
import { setLanguage, t, useT } from "../../i18n/index.js";

export default function GeneralContent({ setPlayerField }) {
  useT();
  const { profiles } = usePlayerData();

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
    </div>
  );
}
