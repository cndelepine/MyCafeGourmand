/* eslint-disable @next/next/no-img-element -- This isolated loopback form has no Next image server; shared RecipeView still uses next/image. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { getCanonicalRecipePath } from "../../src/content/recipe-path";
import { normalizeSearchText } from "../../src/lib/recipe-search";
import {
  backupSchema, changeFormMode, editorLimits, errorResponseSchema, historyResponseSchema,
  isImported, overviewSchema, revisionResponseSchema, simulationNotice,
  type FieldIssue, type IngredientForm, type RecipeForm, type Revision, type TimeForm
} from "./model";

type Overview = z.infer<typeof overviewSchema>;
type Selection = z.infer<typeof revisionResponseSchema>;
type History = z.infer<typeof historyResponseSchema>;
type ContentLocale = "en" | "fr" | "ru";
class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly issues: FieldIssue[]) {
    super(message);
  }
}
async function request<T>(url: string, schema: z.ZodType<T>, input?: unknown): Promise<T> {
  const response = await fetch(url, input === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json", "X-Local-Editor": "fixture-proof" },
    body: JSON.stringify(input), cache: "no-store"
  });
  const value: unknown = await response.json();
  if (!response.ok) {
    const result = errorResponseSchema.safeParse(value);
    if (!result.success) {
      throw new RequestError("Le service local a renvoyé une erreur inconnue. Votre saisie reste dans cette fenêtre.", response.status, []);
    }
    throw new RequestError(result.data.message, response.status, result.data.issues);
  }
  return schema.parse(value);
}
const newKey = () => `new-${crypto.randomUUID()}`;
const blankIngredient = (): IngredientForm => ({
  key: newKey(), mode: "structured", amount: "", unit: "", name: "", plural: "", notes: "", raw: ""
});
const date = (value: string) => new Intl.DateTimeFormat("fr", { dateStyle: "short", timeStyle: "medium" }).format(new Date(value));
const kindLabel: Record<Revision["kind"], string> = {
  original: "Original fictif immuable",
  "authored-fixture": "Recette nouvelle fictive",
  draft: "Brouillon privé",
  "recovery-draft": "Copie privée de récupération",
  "simulated-export": "Simulation acceptée — pas une publication"
};

function Field(props: {
  id: string;
  label: string;
  value: string;
  change: (value: string) => void;
  issues: readonly FieldIssue[];
  multiline?: boolean;
  hint?: string;
  inputMode?: "decimal" | "numeric";
}) {
  const errors = props.issues.filter((issue) => issue.field === props.id);
  const described = [props.hint ? `${props.id}-hint` : "", errors.length ? `${props.id}-error` : ""].filter(Boolean).join(" ");
  const shared = {
    id: props.id, value: props.value,
    "aria-invalid": errors.length > 0,
    "aria-describedby": described || undefined,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => props.change(event.target.value)
  };
  return <div className="field">
    <label htmlFor={props.id}>{props.label}</label>
    {props.multiline ? <textarea {...shared} rows={3} /> : <input {...shared} inputMode={props.inputMode} />}
    {props.hint ? <small id={`${props.id}-hint`}>{props.hint}</small> : null}
    {errors.length > 0 ? <p className="field-error" id={`${props.id}-error`}>{errors.map((error) => error.message).join(" ")}</p> : null}
  </div>;
}
function Section(props: { id: string; title: string; issues: readonly FieldIssue[]; children: ReactNode }) {
  const errors = props.issues.filter((issue) => issue.field === props.id);
  return <section className="form-section" id={props.id} aria-labelledby={`${props.id}-title`}>
    <h3 id={`${props.id}-title`}>{props.title}</h3>
    {errors.length > 0 ? <p className="field-error" id={`${props.id}-error`} role="alert">{errors.map((issue) => issue.message).join(" ")}</p> : null}
    {props.children}
  </section>;
}
function RetainedText(props: { input: { retainedText?: { raw: string } } }) {
  return props.input.retainedText === undefined ? null
    : <p className="interpretation">Texte libre conservé avant le changement de mode : <span>{props.input.retainedText.raw || "(vide)"}</span>.
      {" "}Revenez à Texte libre pour le retrouver. Il reste privé et ne sert pas au calcul.</p>;
}
function DurationField(props: { name: string; label: string; value: TimeForm; savedRaw: string; change: (value: TimeForm) => void; issues: readonly FieldIssue[] }) {
  const id = `times.${props.name}`;
  return <fieldset className="duration">
    <legend>{props.label}</legend>
    <label htmlFor={`${id}.mode`}>Comment indiquer ce temps ?</label>
    <select id={`${id}.mode`} value={props.value.mode} onChange={(event) =>
      props.change(changeFormMode(props.value, z.enum(["minutes", "text", "none"]).parse(event.target.value), props.savedRaw))}>
      <option value="none">Non précisé</option><option value="minutes">Minutes exactes</option><option value="text">Texte libre</option>
    </select>
    {props.value.mode === "minutes" ? <Field id={id} label="Minutes" value={props.value.minutes}
      change={(minutes) => props.change({ ...props.value, minutes })} issues={props.issues} inputMode="numeric"
      hint={`Texte conservé tant que vous ne changez pas ce temps : ${props.value.raw || "non précisé"}`} /> : null}
    {props.value.mode === "text" ? <Field id={id} label="Durée en mots" value={props.value.raw}
      change={(raw) => props.change({ ...props.value, raw })} issues={props.issues}
      hint="Aucune minute ne sera devinée à partir de ce texte." /> : null}
    <RetainedText input={props.value} />
  </fieldset>;
}

function App() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [locale, setLocale] = useState<ContentLocale>("fr");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [form, setForm] = useState<RecipeForm | null>(null);
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [recoverySnapshot, setRecoverySnapshot] = useState<string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [historical, setHistorical] = useState<Selection | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [confirmSimulation, setConfirmSimulation] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const dirty = form !== null && selection !== null && JSON.stringify(form) !== JSON.stringify(selection.revision.form);
  const recoveryIdentity = selection === null || form === null ? null : JSON.stringify({
    recipeId: selection.revision.recipeId,
    expected: { revisionId: selection.revision.revisionId, contentSha256: selection.revision.contentSha256 },
    form
  });
  const recoverySaved = recoverySnapshot !== null && recoverySnapshot === recoveryIdentity;

  const fail = (error: unknown) => {
    setMessage(error instanceof RequestError ? error.message
      : "La connexion ou le contrat local a échoué. Votre saisie reste dans cette fenêtre ; relancez l'essai local avant de réessayer.");
    setIssues(error instanceof RequestError ? error.issues : []);
    if (error instanceof RequestError && error.status === 409) {
      setConflict(true);
      setRecoverySnapshot(null);
    }
  };
  const refresh = async () => {
    const value = await request("/api/overview", overviewSchema);
    setOverview(value);
    return value;
  };
  const accept = (value: Selection) => {
    setSelection(value);
    setForm(structuredClone(value.revision.form));
    setIssues(value.blockers);
    setConflict(false);
    setRecoverySnapshot(null);
    setHistorical(null);
    setPreview(null);
  };
  const action = async (work: () => Promise<void>) => {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      fail(error);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    request("/api/overview", overviewSchema).then(setOverview).catch((error: unknown) => {
      setMessage(error instanceof RequestError ? error.message : "L'essai local n'est pas disponible. Aucun brouillon n'a été chargé.");
    });
  }, []);
  useEffect(() => {
    if (dirty) {
      const warn = (event: BeforeUnloadEvent) => event.preventDefault();
      window.addEventListener("beforeunload", warn);
      return () => window.removeEventListener("beforeunload", warn);
    }
  }, [dirty]);
  useEffect(() => { heading.current?.focus(); }, [selection?.revision.recipeId]);
  useEffect(() => {
    const dialog = modal.current;
    if (confirmSimulation && dialog !== null) {
      dialog.showModal();
      return () => dialog.close();
    }
  }, [confirmSimulation]);
  useEffect(() => {
    const navigate = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) {
        return;
      }
      const parsed = z.strictObject({ kind: z.literal("local-preview-navigation"), path: z.string() }).safeParse(event.data);
      if (parsed.success) {
        setMessage("La navigation reste dans l'essai local. Fermez l'aperçu et utilisez les cartes ou le sélecteur EN / FR / RU ; aucune page réelle n'est ouverte.");
      }
    };
    window.addEventListener("message", navigate);
    return () => window.removeEventListener("message", navigate);
  }, []);
  const leave = () => !pending.current
    && (!dirty || recoverySaved || window.confirm("Votre saisie n'est pas enregistrée. Quitter ce formulaire sans la conserver ?"));
  const open = async (id: string) => {
    if (!leave()) {
      return;
    }
    await action(async () => {
      accept(await request(`/api/view?recipe=${encodeURIComponent(id)}`, revisionResponseSchema));
      setHistory(null);
      setMessage("");
    });
  };
  const mutate = (update: (draft: RecipeForm) => void) => {
    if (pending.current) {
      return;
    }
    setRecoverySnapshot(null);
    setForm((previous) => {
      if (previous === null) {
        return null;
      }
      const next = structuredClone(previous);
      update(next);
      return next;
    });
    setPreview(null);
  };
  const savedSelection = async () => {
    if (selection === null || form === null) {
      throw new RequestError("Choisissez une recette.", 400, []);
    }
    if (!dirty) {
      return selection;
    }
    const value = await request("/api/save", revisionResponseSchema, {
      recipeId: selection.revision.recipeId,
      expected: { revisionId: selection.revision.revisionId, contentSha256: selection.revision.contentSha256 },
      form
    });
    accept(value);
    await refresh();
    return value;
  };
  const save = () => action(async () => {
    if (selection === null || form === null) {
      return;
    }
    const value = await request("/api/save", revisionResponseSchema, {
      recipeId: selection.revision.recipeId,
      expected: { revisionId: selection.revision.revisionId, contentSha256: selection.revision.contentSha256 }, form
    });
    accept(value);
    await refresh();
    setHistory(null);
    setMessage(value.blockers.length === 0 ? "Brouillon privé enregistré. Rien n'est envoyé au site."
      : "Brouillon incomplet enregistré en privé. Les champs signalés bloquent l'aperçu ou la simulation.");
  });
  const showPreview = () => action(async () => {
    const value = await savedSelection();
    if (value.blockers.length > 0) {
      setIssues(value.blockers);
      setMessage("Le brouillon est enregistré, mais les champs signalés bloquent l'aperçu.");
      return;
    }
    setPreview(`/preview?recipe=${encodeURIComponent(value.revision.recipeId)}&revision=${value.revision.revisionId}`);
    setMessage("Aperçu privé de la version enregistrée — vérifiez 1x, 2x et 3x.");
  });
  const showHistory = () => action(async () => {
    if (selection !== null) {
      setHistory(await request(`/api/history?recipe=${encodeURIComponent(selection.revision.recipeId)}`, historyResponseSchema));
      setHistorical(null);
    }
  });
  const restore = (revisionId: string) => {
    if (selection === null || !leave()) {
      return;
    }
    return action(async () => {
      const value = await request("/api/restore", revisionResponseSchema, {
        recipeId: selection.revision.recipeId,
        expected: { revisionId: selection.revision.revisionId, contentSha256: selection.revision.contentSha256 },
        historicalRevisionId: revisionId
      });
      accept(value);
      await refresh();
      setHistory(null);
      setMessage("Version restaurée dans un nouveau brouillon privé. L'historique et la dernière simulation sont conservés.");
    });
  };
  const simulate = () => action(async () => {
    setConfirmSimulation(false);
    const value = await savedSelection();
    await request("/api/simulate", revisionResponseSchema, {
      recipeId: value.revision.recipeId,
      expected: { revisionId: value.revision.revisionId, contentSha256: value.revision.contentSha256 }
    });
    accept(await request(`/api/view?recipe=${encodeURIComponent(value.revision.recipeId)}`, revisionResponseSchema));
    await refresh();
    setHistory(null);
    setMessage(`Simulation acceptée. ${simulationNotice}. La copie simulée est conservée dans l'historique ; aucun Git, hébergement ou service réel n'a été utilisé.`);
  });
  const saveRecovery = () => action(async () => {
    if (selection === null || form === null) {
      return;
    }
    const copied = {
      recipeId: selection.revision.recipeId,
      expected: { revisionId: selection.revision.revisionId, contentSha256: selection.revision.contentSha256 },
      form: structuredClone(form)
    };
    await request("/api/recover", revisionResponseSchema, copied);
    setRecoverySnapshot(JSON.stringify(copied));
    setMessage("Votre copie privée est conservée dans l'historique. Chargez maintenant la version récente ; vous pourrez voir et restaurer votre copie.");
  });
  const download = () => action(async () => {
    const backup = await request("/api/backup", backupSchema);
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(backup, null, 2)}\n`], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "private-recipe-editor-backup.json";
    link.click();
    URL.revokeObjectURL(url);
    setMessage("Sauvegarde privée téléchargée. Gardez-la hors du dépôt et du site public.");
  });
  const importFile = (file: File) => action(async () => {
    if (file.size > editorLimits.archiveBytes) {
      throw new RequestError("La sauvegarde dépasse la taille privée autorisée.", 413, []);
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    const response = await fetch("/api/import", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Local-Editor": "fixture-proof" }, body: text
    });
    const input: unknown = await response.json();
    if (!response.ok) {
      const error = errorResponseSchema.parse(input);
      throw new RequestError(error.message, response.status, error.issues);
    }
    z.strictObject({ recipes: z.number(), revisions: z.number(), sha256: z.string() }).parse(input);
    await refresh();
    setMessage("Sauvegarde importée dans ce magasin privé vide. Les versions et leurs relations ont été vérifiées.");
  });
  const media = selection !== null && isImported(selection.revision.document) ? selection.revision.document.media : [];
  const filtered = overview?.recipes.filter((recipe) => recipe.locale === locale
    && normalizeSearchText([recipe.title, recipe.description, ...recipe.categoryNames].join(" ")).includes(normalizeSearchText(query))) ?? [];

  return <>
    <a href="#content" className="skip-link">Aller au contenu</a>
    <header className="editor-header">
      <div><p className="kicker">Atelier privé</p><h1>Mes recettes — essai local</h1></div>
      <p className="simulation-banner">{simulationNotice}<br /><small>Seulement des recettes et illustrations fictives.</small></p>
    </header>
    <main id="content" className="editor-main" lang="fr">
      <fieldset className="interaction-lock" disabled={busy} aria-busy={busy}>
        <legend className="sr-only">Commandes de l’atelier privé</legend>
      <div className="catalog-controls">
        <label htmlFor="content-locale">Langue du contenu (aucune traduction automatique)</label>
        <select id="content-locale" value={locale} onChange={(event) => {
          if (leave()) {
            setLocale(z.enum(["en", "fr", "ru"]).parse(event.target.value));
            setSelection(null); setForm(null); setRecoverySnapshot(null); setHistory(null); setPreview(null); setQuery(""); setMessage("");
          }
        }}><option value="en">EN — English</option><option value="fr">FR — Français</option><option value="ru">RU — Русский</option></select>
      </div>
      {message ? <div className={issues.length || conflict ? "status status-error" : "status"} role="status" aria-live="polite">{message}</div> : null}
      {conflict ? <section className="conflict" role="alert" aria-label="Conflit entre fenêtres">
        <h2>Les deux saisies sont conservées</h2>
        <p>Aucune version n’a été écrasée. Conservez d’abord votre saisie comme copie privée, puis comparez les versions dans l’historique.</p>
        <button type="button" disabled={busy || recoverySaved} onClick={saveRecovery}>Conserver ma copie de récupération</button>
        <button type="button" disabled={busy} onClick={() => {
          if (selection !== null) {
            void open(selection.revision.recipeId);
          }
        }}>Charger la version récente</button>
      </section> : null}
      {selection === null ? <>
        <div className="catalog-actions">
          <Field id="search" label="Rechercher une recette fictive" value={query} change={setQuery} issues={[]} hint="Titre, description ou catégorie ; les mots restent dans cette langue." />
          <button type="button" disabled={busy || overview === null} onClick={() => { setCreating(true); setNewTitle(""); }}>Nouvelle recette</button>
        </div>
        {creating ? <section className="new-recipe" aria-label="Créer une nouvelle recette">
          <h2>Une nouvelle recette, sans image</h2>
          <p>L’adresse est proposée une seule fois avec ce titre. Elle ne changera pas quand vous corrigerez le titre.</p>
          <Field id="new-title" label="Titre de la nouvelle recette" value={newTitle} change={setNewTitle} issues={issues} />
          <div className="button-row"><button type="button" disabled={busy || newTitle.trim() === ""} onClick={() => void action(async () => {
            accept(await request("/api/create", revisionResponseSchema, { locale, title: newTitle }));
            await refresh(); setCreating(false); setMessage("Nouveau brouillon privé créé. Complétez les ingrédients et les étapes avant l'aperçu.");
          })}>Créer le brouillon privé</button><button type="button" onClick={() => setCreating(false)}>Annuler</button></div>
        </section> : null}
        <p aria-live="polite">{overview === null ? "Ouverture de l'essai local…" : `${filtered.length} recettes fictives dans cette langue`}</p>
        <div className="recipe-cards">
          {filtered.map((recipe) => <article className="recipe-card-local" key={recipe.id} lang={recipe.locale}>
            {recipe.hero ? <img src={recipe.hero.path} alt={recipe.hero.alt ?? ""} width={160} height={120} /> : <p className="image-free">Sans image</p>}
            <div><p className="kicker">{recipe.categoryNames.join(" · ")}</p><h2>{recipe.title || "Brouillon sans titre"}</h2>
              <p>{recipe.description}</p><p>{recipe.draft ? "Brouillon privé" : "Recette fictive de l'essai"}{recipe.simulated ? " · Simulation conservée" : ""}</p>
              <button type="button" disabled={busy} onClick={() => void open(recipe.id)}>Ouvrir la recette</button>
            </div>
          </article>)}
        </div>
      </> : form === null ? null : <>
        <div className="button-row"><button type="button" disabled={busy} onClick={() => {
          if (leave()) { setSelection(null); setForm(null); setRecoverySnapshot(null); setHistory(null); setPreview(null); setMessage(""); }
        }}>Retour aux recettes</button><button type="button" disabled={busy} onClick={showHistory}>Historique</button></div>
        <h2 ref={heading} tabIndex={-1} className="editing-title">Modifier la recette <span lang={selection.revision.document.locale}>{form.title || "sans titre"}</span></h2>
        <p>Langue choisie : <strong>{selection.revision.document.locale.toUpperCase()}</strong>. Les informations techniques et les données protégées ne sont pas modifiables ici.</p>
        <div className="address"><span>Adresse prévue et stable — aucune publication</span><output aria-label="Adresse stable de la recette">mycafegourmand.com{getCanonicalRecipePath(selection.revision.document)}</output></div>
        <p className="save-facts">Dernier enregistrement privé : {date(selection.revision.savedAt)}. Les dates publiques ne changent pas lors d’un enregistrement.</p>
        <form id="form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div className="editor-toolbar">
            <button type="submit" disabled={busy}>Enregistrer le brouillon</button>
            <button type="button" disabled={busy} onClick={showPreview}>Aperçu</button>
            <button type="button" disabled={busy} onClick={() => setConfirmSimulation(true)}>Publier (simulation)</button>
            <span aria-live="polite">{busy ? "Travail local en cours…" : dirty ? "Modifications non enregistrées" : "Version enregistrée"}</span>
          </div>
          {issues.filter((issue) => issue.field === "form").map((issue, position) => <p key={position} className="field-error" role="alert">{issue.message}</p>)}
          {selection.revision.notices.map((notice) => <p className="interpretation" key={notice}>{notice}</p>)}
          <Section id="intro" title="La recette" issues={issues}>
            <Field id="title" label="Titre" value={form.title} change={(title) => mutate((draft) => { draft.title = title; })} issues={issues} />
            <Field id="description" label="Description (facultative)" value={form.description} change={(description) => mutate((draft) => { draft.description = description; })} issues={issues} multiline />
            <Field id="notes" label="Notes de la recette (facultatives)" value={form.notes} change={(notes) => mutate((draft) => { draft.notes = notes; })} issues={issues} multiline />
          </Section>
          <Section id="servings" title="Portions" issues={issues}>
            <label htmlFor="servings-mode">Comment indiquer les portions ?</label>
            <select id="servings-mode" value={form.servings.mode} onChange={(event) => mutate((draft) => {
              draft.servings = changeFormMode(draft.servings, z.enum(["structured", "text", "none"]).parse(event.target.value),
                selection.revision.form.servings.raw);
            })}><option value="none">Non précisées</option><option value="structured">Quantité précise ou plage</option><option value="text">Texte libre, non multipliable</option></select>
            {form.servings.mode === "structured" ? <div className="field-grid">
              <Field id="servings-amount" label="Nombre de portions" value={form.servings.amount} change={(amount) => mutate((draft) => { draft.servings.amount = amount; })} issues={issues.map((issue) => issue.field === "servings" ? { ...issue, field: "servings-amount" } : issue)} inputMode="decimal" hint="Exemples : 4 ou 4–6." />
              <Field id="servings-unit" label="Mot pour les portions" value={form.servings.unit} change={(unit) => mutate((draft) => { draft.servings.unit = unit; })} issues={issues} />
            </div> : form.servings.mode === "text" ? <Field id="servings-raw" label="Portions en mots" value={form.servings.raw} change={(raw) => mutate((draft) => { draft.servings.raw = raw; })} issues={issues} hint="Ce texte reste identique à 1x, 2x et 3x." /> : null}
            <RetainedText input={form.servings} />
          </Section>
          <Section id="times" title="Temps" issues={issues}>
            <div className="time-grid">{([
              ["prep", "Préparation"], ["cook", "Cuisson"], ["rest", "Repos"], ["total", "Temps total"], ["custom", "Autre temps"]
            ] as const).map(([name, label]) => <DurationField key={name} name={name} label={label} value={form.times[name]}
              savedRaw={selection.revision.form.times[name].raw}
              change={(value) => mutate((draft) => { draft.times[name] = value; })} issues={issues} />)}</div>
            {form.times.custom.mode !== "none" ? <Field id="custom-label" label="Nom de l'autre temps (facultatif)" value={form.times.customLabel}
              change={(label) => mutate((draft) => { draft.times.customLabel = label; })} issues={issues} /> : null}
          </Section>
          <Section id="ingredientGroups" title="Ingrédients" issues={issues}>
            {form.ingredientGroups.map((group, groupPosition) => <fieldset className="group" key={group.key}>
              <legend>Groupe d’ingrédients {groupPosition + 1}</legend>
              <Field id={`ingredient-group-${group.key}`} label="Titre du groupe (facultatif)" value={group.name}
                change={(name) => mutate((draft) => { draft.ingredientGroups[groupPosition]!.name = name; })} issues={issues} />
              {group.items.map((item, itemPosition) => {
                const prefix = `ingredient:${group.key}:${item.key}`;
                const change = (value: Partial<IngredientForm>) => mutate((draft) => {
                  Object.assign(draft.ingredientGroups[groupPosition]!.items[itemPosition]!, value);
                });
                return <fieldset className="item" key={item.key} data-testid={`ingredient-${groupPosition}-${itemPosition}`}>
                  <legend>Ingrédient {itemPosition + 1}</legend>
                  <label htmlFor={`${prefix}.mode`}>Mode de l’ingrédient</label>
                  <select id={`${prefix}.mode`} value={item.mode} onChange={(event) => mutate((draft) => {
                    const savedRaw = selection.revision.form.ingredientGroups.find((entry) => entry.key === group.key)?.items
                      .find((entry) => entry.key === item.key)?.raw ?? "";
                    draft.ingredientGroups[groupPosition]!.items[itemPosition] = changeFormMode(item,
                      z.enum(["structured", "text"]).parse(event.target.value), savedRaw);
                  })}>
                    <option value="structured">Quantité, unité et nom</option><option value="text">Texte libre, non multipliable</option>
                  </select>
                  {item.mode === "structured" ? <div className="field-grid">
                    <Field id={`${prefix}.amount`} label="Quantité" value={item.amount} change={(amount) => change({ amount })} issues={issues} inputMode="decimal" hint="Exemples : 2, 0,5 ou 1–2. Pas de quantité devinée." />
                    <Field id={`${prefix}.unit`} label="Unité (facultative)" value={item.unit} change={(unit) => change({ unit })} issues={issues} />
                    <Field id={`${prefix}.name`} label="Nom de l'ingrédient" value={item.name} change={(name) => change({ name })} issues={issues} />
                    <Field id={`${prefix}.plural`} label="Nom au pluriel (facultatif)" value={item.plural} change={(plural) => change({ plural })} issues={issues} />
                    <Field id={`${prefix}.notes`} label="Précision (facultative)" value={item.notes} change={(notes) => change({ notes })} issues={issues} />
                  </div> : <Field id={`${prefix}.raw`} label="Texte de l'ingrédient" value={item.raw} change={(raw) => change({ raw })} issues={issues} multiline hint="Le texte est conservé mot pour mot ; cet ingrédient ne sera pas multiplié." />}
                  {issues.filter((issue) => issue.field === `${prefix}.raw` && item.mode === "structured"
                    || issue.field === `${prefix}.name` && item.mode === "text").map((issue) =>
                    <p className="field-error" key={issue.field} role="alert">{issue.message}</p>)}
                  <p className="source-wording">Texte enregistré : <span lang={selection.revision.document.locale}>{item.raw || "à compléter"}</span></p>
                  <RetainedText input={item} />
                  <div className="button-row">
                    <button type="button" disabled={itemPosition === 0} onClick={() => mutate((draft) => {
                      const items = draft.ingredientGroups[groupPosition]!.items;
                      [items[itemPosition - 1], items[itemPosition]] = [items[itemPosition]!, items[itemPosition - 1]!];
                    })}>Monter l’ingrédient</button>
                    <button type="button" onClick={() => mutate((draft) => { draft.ingredientGroups[groupPosition]!.items.splice(itemPosition, 1); })}>Retirer l’ingrédient</button>
                  </div>
                </fieldset>;
              })}
              <div className="button-row"><button type="button" onClick={() => mutate((draft) => { draft.ingredientGroups[groupPosition]!.items.push(blankIngredient()); })}>Ajouter un ingrédient</button>
                <button type="button" onClick={() => mutate((draft) => { draft.ingredientGroups.splice(groupPosition, 1); })}>Retirer ce groupe d’ingrédients</button></div>
            </fieldset>)}
            <button type="button" onClick={() => mutate((draft) => { draft.ingredientGroups.push({ key: newKey(), name: "", items: [blankIngredient()] }); })}>Ajouter un groupe d’ingrédients</button>
          </Section>
          <Section id="instructionGroups" title="Étapes" issues={issues}>
            {form.instructionGroups.map((group, groupPosition) => <fieldset className="group" key={group.key}>
              <legend>Groupe d’étapes {groupPosition + 1}</legend>
              <Field id={`instruction-group-${group.key}`} label="Titre du groupe d'étapes (facultatif)" value={group.name}
                change={(name) => mutate((draft) => { draft.instructionGroups[groupPosition]!.name = name; })} issues={issues} />
              {group.steps.map((step, stepPosition) => <fieldset className="item" key={step.key} data-testid={`step-${groupPosition}-${stepPosition}`}>
                <legend>Étape {stepPosition + 1}</legend>
                <Field id={`instruction:${group.key}:${step.key}.text`} label="Texte de l'étape" value={step.text}
                  change={(text) => mutate((draft) => { draft.instructionGroups[groupPosition]!.steps[stepPosition]!.text = text; })} issues={issues} multiline />
                {step.photo === null ? null : <figure><img src={media.find((asset) => asset.id === step.photo)?.path}
                  alt={media.find((asset) => asset.id === step.photo)?.alt ?? ""} width={160} height={120} /><figcaption>Illustration fictive existante. Son retrait bloque la simulation, pas l’enregistrement privé.</figcaption></figure>}
                <div className="button-row"><button type="button" disabled={stepPosition === 0} onClick={() => mutate((draft) => {
                  const steps = draft.instructionGroups[groupPosition]!.steps;
                  [steps[stepPosition - 1], steps[stepPosition]] = [steps[stepPosition]!, steps[stepPosition - 1]!];
                })}>Monter l’étape</button><button type="button" onClick={() => mutate((draft) => { draft.instructionGroups[groupPosition]!.steps.splice(stepPosition, 1); })}>Retirer l’étape</button></div>
              </fieldset>)}
              <div className="button-row"><button type="button" onClick={() => mutate((draft) => { draft.instructionGroups[groupPosition]!.steps.push({ key: newKey(), text: "", photo: null }); })}>Ajouter une étape</button>
                <button type="button" onClick={() => mutate((draft) => { draft.instructionGroups.splice(groupPosition, 1); })}>Retirer ce groupe d’étapes</button></div>
            </fieldset>)}
            <button type="button" onClick={() => mutate((draft) => { draft.instructionGroups.push({ key: newKey(), name: "", steps: [{ key: newKey(), text: "", photo: null }] }); })}>Ajouter un groupe d’étapes</button>
          </Section>
          <Section id="equipment" title="Matériel (facultatif)" issues={issues}>
            {form.equipment.length === 0 ? <p>Aucun matériel indiqué. Les données non renseignées restent intactes tant que vous ne changez rien.</p> : null}
            {form.equipment.map((item, position) => <fieldset className="item" key={item.key}><legend>Matériel {position + 1}</legend>
              <div className="field-grid">{(["name", "amount", "notes"] as const).map((field) => <Field key={field} id={`equipment-${item.key}-${field}`}
                label={field === "name" ? "Nom du matériel" : field === "amount" ? "Nombre en mots (facultatif)" : "Précision du matériel (facultative)"}
                value={item[field]} change={(value) => mutate((draft) => { draft.equipment[position]![field] = value; })} issues={issues} />)}</div>
              <button type="button" onClick={() => mutate((draft) => { draft.equipment.splice(position, 1); })}>Retirer ce matériel</button>
            </fieldset>)}
            <button type="button" onClick={() => mutate((draft) => { draft.equipment.push({ key: newKey(), name: "", amount: "", notes: "" }); })}>Ajouter du matériel</button>
          </Section>
          <Section id="categories" title="Catégories existantes" issues={issues}>
            <p>Choisissez les identités approuvées de cette langue. La création de catégories n’est pas disponible.</p>
            {overview?.categories.filter((category) => category.locale === selection.revision.document.locale).map((category) => <label className="checkbox" key={category.identity}>
              <input type="checkbox" checked={form.categoryIds.includes(category.identity)} onChange={(event) => mutate((draft) => {
                draft.categoryIds = event.target.checked ? [...draft.categoryIds, category.identity] : draft.categoryIds.filter((id) => id !== category.identity);
              })} /><span lang={category.locale}>{category.name}</span>
            </label>)}
          </Section>
          <Section id="photos" title="Illustrations existantes" issues={issues}>
            {media.length === 0 ? <p>Cette recette nouvelle reste sans image. Aucun ajout ou téléchargement de photo n’est disponible.</p> : null}
            {form.mediaAlts.map((item, position) => <div className="photo-row" key={item.key}>
              <img src={media.find((asset) => asset.id === item.key)?.path} alt={item.alt} width={160} height={120} />
              <Field id={`photo-${position}`} label="Description de l'illustration (fournie par l'auteur)" value={item.alt}
                change={(alt) => mutate((draft) => { draft.mediaAlts[position]!.alt = alt; })} issues={issues}
                hint="Aucun texte n'est inventé à partir du nom de fichier." />
            </div>)}
          </Section>
        </form>
        {confirmSimulation ? <dialog ref={modal} className="confirmation" aria-labelledby="simulation-title"
          onCancel={(event) => { event.preventDefault(); setConfirmSimulation(false); }}>
          <h2 id="simulation-title">{simulationNotice}</h2>
          <p>Cette action vérifie une version immuable et le catalogue fictif complet. Le résultat reste dans ce magasin privé. Il n’y a aucun export Git, téléversement, déploiement ou service de publication.</p>
          <p><strong>Futur service, non activé :</strong> les pages famille seraient sur invitation, mais les recettes dans Git public et les photos Blob seraient publiques. Un échec de déploiement ne rendrait pas ces exports privés.</p>
          <div className="button-row"><button type="button" disabled={busy} onClick={simulate}>Valider la simulation</button><button type="button" onClick={() => setConfirmSimulation(false)}>Annuler la simulation</button></div>
        </dialog> : null}
        {preview ? <section className="preview-panel" aria-label="Aperçu privé">
          <h2>Aperçu privé — 1x / 2x / 3x</h2><button type="button" onClick={() => setPreview(null)}>Fermer l’aperçu</button>
          <iframe ref={frame} src={preview} title="Aperçu privé de la recette" />
        </section> : null}
        {history ? <section className="history" aria-label="Historique privé">
          <h2>Historique privé</h2><p>Voir ne change rien. Restaurer crée une nouvelle version ; aucune version ni adresse n’est supprimée.</p>
          <ol>{history.revisions.map((revision, position) => <li key={revision.revisionId}>
            <div><strong>{kindLabel[revision.kind]}</strong><time dateTime={revision.savedAt}>{date(revision.savedAt)}</time></div>
            <div className="button-row"><button type="button" data-testid={`history-view-${position}`} disabled={busy} onClick={() => void action(async () => {
              setHistorical(await request(`/api/view?recipe=${encodeURIComponent(selection.revision.recipeId)}&revision=${revision.revisionId}`, revisionResponseSchema));
            })} aria-label={`Voir la version ${position + 1}`}>Voir</button>
              <button type="button" disabled={busy} onClick={() => restore(revision.revisionId)} aria-label={`Restaurer la version ${position + 1}`}>Restaurer comme brouillon</button></div>
          </li>)}</ol>
          {history.nextCursor ? <button type="button" disabled={busy} onClick={() => void action(async () => {
            const next = await request(`/api/history?recipe=${encodeURIComponent(selection.revision.recipeId)}&cursor=${encodeURIComponent(history.nextCursor!)}`, historyResponseSchema);
            setHistory(next);
          })}>Versions précédentes</button> : null}
          <button type="button" onClick={() => { setHistory(null); setHistorical(null); }}>Fermer l’historique</button>
          {historical ? <article className="historical-view" aria-label="Version historique en lecture seule">
            <h3 lang={historical.revision.document.locale}>{historical.revision.document.title || "Brouillon sans titre"}</h3>
            <p>{kindLabel[historical.revision.kind]} — {date(historical.revision.savedAt)}</p>
            <p lang={historical.revision.document.locale}>{historical.revision.document.description}</p>
            <h4>Ingrédients enregistrés</h4><ul lang={historical.revision.document.locale}>{historical.revision.document.recipe.ingredientGroups.flatMap((group, groupPosition) =>
              group.items.map((item, position) => <li key={`${groupPosition}-${position}`}>{item.raw || "Ingrédient à compléter"}</li>))}</ul>
            <h4>Étapes enregistrées</h4><ol lang={historical.revision.document.locale}>{historical.revision.document.recipe.instructionGroups.flatMap((group, groupPosition) =>
              group.steps.map((step, position) => <li key={`${groupPosition}-${position}`}>{step.text || "Étape à compléter"}</li>))}</ol>
            <p lang={historical.revision.document.locale}>{historical.revision.document.recipe.notes}</p>
            <h4>Textes privés conservés lors des changements de mode</h4>
            {historical.revision.form.ingredientGroups.flatMap((group) => group.items.map((item) =>
              item.retainedText === undefined ? null : <RetainedText key={`${group.key}:${item.key}`} input={item} />))}
            {(["prep", "cook", "rest", "total", "custom"] as const).map((key) =>
              <RetainedText key={key} input={historical.revision.form.times[key]} />)}
            <RetainedText input={historical.revision.form.servings} />
            {historical.blockers.length > 0 ? <p>Cette version est conservée, mais doit être complétée avant un aperçu ou une simulation.</p> : null}
            {historical.blockers.length === 0 ? <iframe className="historical-preview"
              src={`/preview?recipe=${encodeURIComponent(historical.revision.recipeId)}&revision=${historical.revision.revisionId}`}
              title="Aperçu de la version historique" /> : null}
            <button type="button" disabled={busy} onClick={() => restore(historical.revision.revisionId)}>Restaurer cette version comme nouveau brouillon</button>
          </article> : null}
        </section> : null}
      </>}
      <details className="backup-controls"><summary>Sauvegarde privée de l’essai</summary>
        <p>La sauvegarde contient des brouillons privés. Gardez-la hors de Git et du site. L’import exige un autre magasin privé vide, préparé par l’administrateur ; il ne peut pas écraser celui-ci.</p>
        <button type="button" disabled={busy || overview === null} onClick={download}>Exporter la sauvegarde privée</button>
        {overview?.recipes.length === 0 ? <label>Importer la sauvegarde privée<input type="file" accept=".json,application/json" disabled={busy}
          onChange={(event) => { const file = event.target.files?.[0]; if (file !== undefined) { void importFile(file); } }} /></label> : null}
      </details>
      <p className="human-gate">Essai automatisé possible ; session de Maman sans assistance : <strong>NON EFFECTUÉE</strong>. Aucun choix de CMS, de compte, d’authentification ou d’hébergement réel n’est fait ici.</p>
      </fieldset>
    </main>
  </>;
}

const root = document.getElementById("root");
if (root === null) {
  throw new Error("The isolated editor root is missing.");
}
createRoot(root).render(<App />);
