import { t } from "../../i18n/index.js";

// The goal named for tooltips and the matches panel.
export function goalLabel(goal) {
  if (!goal.scorer) return t("Goal");
  return goal.ownGoal ? t("Own goal by {name}", { name: goal.scorer }) : t("Goal by {name}", { name: goal.scorer });
}
