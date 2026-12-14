import { formatDate } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  type IntegrationActionView,
  type IntegrationPlacesView,
  type IntegrationView,
  placeWords,
} from "@shared/integrations";
import { Button } from "../design";
import { ruleWords } from "./IntegrationRule";

/**
 * The Always choice the place keeps for the call this action is named for
 * (INF-9048), under the action: that the place stopped asking, and what that
 * means under the action's rule now. The place keeps it, so it has no Remove.
 */
export function ActionPlaceKept({
  action,
  asker,
}: {
  action: IntegrationActionView;
  /** The connection's place that asks itself, whose name Always allowed takes. */
  asker?: string;
}) {
  const kept = action.placeKept;
  if (!kept) return null;
  const said = {
    asker: kept.asker,
    choice: kept.label,
    date: formatDate(kept.at, { dateStyle: "medium" }),
  };
  const words =
    action.rule === "ask"
      ? m.settingsIntegrationsPlaceKeptAsks(said)
      : action.rule === "allow"
        ? m.settingsIntegrationsPlaceKeptAllowed({
            ...said,
            rule: ruleWords("allow", asker),
          })
        : m.settingsIntegrationsPlaceKeptOff(said);
  return (
    <li
      className="fm-integrations-place"
      data-integration-place-kept={action.name}
      data-integration-place-kept-rule={action.rule}
    >
      <span className="fm-integrations-place-kind">
        {m.settingsIntegrationsPlaceKept({ asker: kept.asker })}
      </span>
      <span className="fm-integrations-place-words">{words}</span>
    </li>
  );
}

/**
 * The places an action always runs in (INF-7339 piece 2), each a row under
 * the action with its Remove, which the keyboard reaches as any button.
 */
export function ActionPlaces({
  integration,
  action,
  places,
  onForget,
}: {
  integration: IntegrationView;
  action: string;
  places: IntegrationPlacesView["places"];
  onForget: (action: string, scope: string) => void;
}) {
  const kept = places.filter(
    (place) => place.integration === integration.id && place.action === action,
  );
  return kept.map((place) => {
    const words = placeWords(place);
    return (
      <li
        key={`place-${action}-${place.scope}`}
        className="fm-integrations-place"
        data-integration-place={place.scope}
        data-integration-place-action={action}
      >
        <span className="fm-integrations-place-kind">{m.settingsIntegrationsPlace()}</span>
        <span className="fm-integrations-place-words">{words}</span>
        <Button
          variant="ghost"
          size="sm"
          aria-description={m.settingsIntegrationsPlaceRemoveLabel({ place: words })}
          onClick={() => onForget(action, place.scope)}
        >
          {m.settingsIntegrationsPlaceRemove()}
        </Button>
      </li>
    );
  });
}

/** Each open task's yeses on this connection, by task; each ends when its task closes. */
export function TaskYeses({
  integration,
  tasks,
}: {
  integration: IntegrationView;
  tasks: IntegrationPlacesView["tasks"];
}) {
  const label = (name: string) =>
    integration.actions.find((action) => action.name === name)?.label ?? name;
  const shown = tasks.flatMap((task) => {
    const yeses = task.yeses.filter((yes) => yes.integration === integration.id);
    return yeses.length ? [{ ...task, yeses }] : [];
  });
  if (!shown.length) return null;
  return (
    <section className="fm-integrations-task-yeses" data-integration-task-yeses={integration.id}>
      <div className="fm-integrations-keys-head">
        {m.settingsIntegrationsTaskYeses()} · {m.settingsIntegrationsTaskYesesNote()}
      </div>
      <ul>
        {shown.map((task) => (
          <li key={task.task} data-integration-task-yes={task.key ?? task.task}>
            <span className="fm-integrations-task-yes-title">
              {task.key ? <span className="inf-mono">{task.key}</span> : null} {task.title}
            </span>
            {task.yeses.map((yes) => (
              <span
                key={`${yes.action}-${yes.words}`}
                className="fm-integrations-task-yes-line"
                data-integration-task-yes-action={yes.action}
              >
                {m.settingsIntegrationsTaskYes({
                  action: label(yes.action),
                  place: placeWords(yes),
                })}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
