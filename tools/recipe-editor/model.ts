import { z } from "zod";
import {
  authoredRecipeDocumentV2Schema,
  importedRecipeDocumentV2Schema,
  localeSchema,
  recipeContentLimits
} from "../../src/content/schema";

export const editorLimits = Object.freeze({
  recipes: 24,
  revisions: 512,
  revisionBytes: recipeContentLimits.maxFileBytes,
  archiveBytes: 16_777_216,
  requestBytes: 2_097_152,
  historyDefault: 25,
  historyMax: 100
});
export const foundationCheckpoint = "386c61863efa8dac3c5735bc46bbc6deaaca735d";
export const simulationNotice = "Simulation uniquement — rien n'est publié";

const text = z.string().max(recipeContentLimits.maxStringLength);
const key = z.string().regex(/^(?:0|[1-9]\d*|new-[a-f0-9-]{36})$/u).max(80);
const index = z.number().int().nonnegative().safe();
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const uuid = z.uuid();
const ingredientShape = authoredRecipeDocumentV2Schema.shape.recipe.shape
  .ingredientGroups.element.shape.items.element.shape;
const draftIngredient = z.strictObject({
  ...ingredientShape, raw: text, name: text, pluralName: text.optional()
});
const draftIngredientGroup = z.strictObject({
  displayIndex: index.optional(),
  name: text.nullable(),
  items: z.array(draftIngredient).max(recipeContentLimits.maxIngredientsPerGroup)
});
const draftStep = z.strictObject({ displayIndex: index.optional(), text });
const draftInstructionGroup = z.strictObject({
  displayIndex: index.optional(),
  name: text.nullable(),
  steps: z.array(draftStep).max(recipeContentLimits.maxStepsPerGroup)
});
const draftDuration = z.strictObject({ raw: text, minutes: z.number().int().nonnegative().safe().nullable() });
const draftTimes = z.strictObject({
  prep: draftDuration.nullable(),
  cook: draftDuration.nullable(),
  rest: draftDuration.nullable(),
  total: draftDuration.nullable(),
  custom: z.strictObject({ label: text.nullable(), duration: draftDuration }).nullable()
});
const draftEquipment = authoredRecipeDocumentV2Schema.shape.recipe.shape.equipment
  .unwrap().unwrap().element.extend({ name: text });
const draftBody = {
  notes: text.nullable(),
  times: draftTimes,
  ingredientGroups: z.array(draftIngredientGroup).max(recipeContentLimits.maxIngredientGroups),
  instructionGroups: z.array(draftInstructionGroup).max(recipeContentLimits.maxInstructionGroups),
  equipment: z.array(draftEquipment).max(recipeContentLimits.maxEquipment).nullable().optional()
};
const draftAuthored = z.strictObject({
  ...authoredRecipeDocumentV2Schema.shape,
  title: text,
  description: text.nullable(),
  recipe: z.strictObject({ ...authoredRecipeDocumentV2Schema.shape.recipe.shape, ...draftBody })
}).superRefine((document, context) => {
  if (document.id !== `authored:recipe:${document.source.recordId}`) {
    context.addIssue({ code: "custom", path: ["id"], message: "Authored identity mismatch." });
  }
});
const draftImported = z.strictObject({
  ...importedRecipeDocumentV2Schema.shape,
  title: text,
  description: text.nullable(),
  recipe: z.strictObject({
    ...importedRecipeDocumentV2Schema.shape.recipe.shape,
    ...draftBody,
    ingredientGroups: z.array(draftIngredientGroup.extend({
      displayIndex: index,
      items: z.array(draftIngredient.extend({ displayIndex: index }))
        .max(recipeContentLimits.maxIngredientsPerGroup)
    })).max(recipeContentLimits.maxIngredientGroups),
    instructionGroups: z.array(draftInstructionGroup.extend({
      displayIndex: index,
      steps: z.array(draftStep.extend({ displayIndex: index, mediaId: text.nullable() }))
        .max(recipeContentLimits.maxStepsPerGroup)
    })).max(recipeContentLimits.maxInstructionGroups),
    equipment: z.array(draftEquipment.extend({ displayIndex: index }))
      .max(recipeContentLimits.maxEquipment).nullable().optional()
  })
});

const draftDocumentUnion = z.union([draftImported, draftAuthored]);
export type DraftDocument = z.infer<typeof draftDocumentUnion>;
// Validation must not rebuild persisted object order or optional-field presence.
export const draftDocumentSchema = z.custom<DraftDocument>(
  (input): input is DraftDocument => draftDocumentUnion.safeParse(input).success
);
export type ImportedDraft = z.infer<typeof draftImported>;
export type AuthoredDraft = z.infer<typeof draftAuthored>;
export type DraftIngredient = z.infer<typeof draftIngredient>;

export function isImported(document: DraftDocument): document is ImportedDraft {
  return "media" in document;
}

const retainedTextSchema = z.strictObject({
  kind: z.literal("text-mode-recovery"),
  raw: text,
  baseRaw: text
});
type ModeInput = {
  mode: "structured" | "minutes" | "text" | "none";
  raw: string;
  retainedText?: z.infer<typeof retainedTextSchema>;
};
export function changeFormMode<T extends ModeInput>(input: T, mode: T["mode"], savedRaw: string): T {
  const next = { ...input, mode };
  if (input.mode === "text" && mode !== "text") {
    next.retainedText = { kind: "text-mode-recovery", raw: input.raw, baseRaw: savedRaw };
    next.raw = savedRaw;
  } else if (mode === "text" && input.mode !== "text" && input.retainedText !== undefined) {
    next.raw = input.retainedText.raw;
    delete next.retainedText;
  }
  return next;
}

const quantityForm = z.strictObject({
  mode: z.enum(["structured", "text", "none"]),
  amount: text,
  unit: text,
  raw: text,
  retainedText: retainedTextSchema.optional()
});
const ingredientForm = z.strictObject({
  key, mode: z.enum(["structured", "text"]),
  amount: text, unit: text, name: text, plural: text, notes: text, raw: text,
  retainedText: retainedTextSchema.optional()
});
const timeForm = z.strictObject({
  mode: z.enum(["minutes", "text", "none"]),
  minutes: text,
  raw: text,
  retainedText: retainedTextSchema.optional()
});
export const formSchema = z.strictObject({
  title: text,
  description: text,
  notes: text,
  servings: quantityForm,
  times: z.strictObject({
    prep: timeForm, cook: timeForm, rest: timeForm, total: timeForm, custom: timeForm,
    customLabel: text
  }),
  ingredientGroups: z.array(z.strictObject({
    key, name: text,
    items: z.array(ingredientForm).max(recipeContentLimits.maxIngredientsPerGroup)
  })).max(recipeContentLimits.maxIngredientGroups),
  instructionGroups: z.array(z.strictObject({
    key, name: text,
    steps: z.array(z.strictObject({ key, text, photo: z.string().max(256).nullable() }))
      .max(recipeContentLimits.maxStepsPerGroup)
  })).max(recipeContentLimits.maxInstructionGroups),
  equipment: z.array(z.strictObject({ key, name: text, amount: text, notes: text }))
    .max(recipeContentLimits.maxEquipment),
  categoryIds: z.array(z.string().min(1).max(256)).max(recipeContentLimits.maxTaxonomies),
  mediaAlts: z.array(z.strictObject({ key: z.string().min(1).max(256), alt: text }))
    .max(recipeContentLimits.maxMedia)
});
export type RecipeForm = z.infer<typeof formSchema>;
export type IngredientForm = z.infer<typeof ingredientForm>;
export type TimeForm = z.infer<typeof timeForm>;

export const fieldIssueSchema = z.strictObject({
  field: z.string().min(1).max(256),
  code: z.enum(["incomplete", "number", "media", "category", "conflict", "contract"]),
  message: z.string().min(1).max(500)
});
export type FieldIssue = z.infer<typeof fieldIssueSchema>;
const issues = z.array(fieldIssueSchema).max(128);
export class EditorError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly issues: FieldIssue[] = []
  ) {
    super(message);
    this.name = "EditorError";
  }
}

export const allocationSchema = z.strictObject({
  ingredientGroups: z.array(index).max(2048),
  ingredientItems: z.record(z.string().regex(/^\d+$/u), z.array(index).max(4096)),
  instructionGroups: z.array(index).max(2048),
  instructionSteps: z.record(z.string().regex(/^\d+$/u), z.array(index).max(4096)),
  equipment: z.array(index).max(4096)
});
export type Allocations = z.infer<typeof allocationSchema>;
export const publicBindingSchema = z.strictObject({
  kind: z.literal("synthetic-local-fixture"),
  codeCheckpoint: z.literal(foundationCheckpoint),
  gitCommit: z.null(),
  gitBlob: z.null(),
  contentSha256: digest
});
export const simulationSchema = z.strictObject({
  status: z.literal("simulation-only"),
  notice: z.literal(simulationNotice),
  selectedRevisionId: uuid,
  selectedContentSha256: digest,
  acceptedAt: z.iso.datetime({ offset: true }),
  exportSha256: digest,
  indexSha256: digest,
  catalogSha256: digest,
  target: z.null()
});
export const revisionSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.enum(["original", "authored-fixture", "draft", "recovery-draft", "simulated-export"]),
  revisionId: uuid,
  recipeId: z.string().min(1).max(256),
  parentRevisionId: uuid.nullable(),
  baseRevisionId: uuid.nullable(),
  contentSha256: digest,
  savedAt: z.iso.datetime({ offset: true }),
  publicBinding: publicBindingSchema,
  document: draftDocumentSchema,
  form: formSchema,
  inputIssues: issues,
  notices: z.array(z.string().max(500)).max(128),
  audit: z.strictObject({ actor: z.enum(["synthetic-seed", "local-browser", "local-restore", "local-simulation"]) }),
  simulation: simulationSchema.nullable()
});
export type Revision = z.infer<typeof revisionSchema>;
export const recipeStateSchema = z.strictObject({
  id: z.string().min(1).max(256),
  rootRevisionId: uuid,
  currentRevisionId: uuid,
  simulatedRevisionId: uuid.nullable(),
  allocations: allocationSchema
});
export type RecipeState = z.infer<typeof recipeStateSchema>;
export const revisionRowSchema = z.strictObject({
  sequence: z.number().int().positive().safe(),
  sha256: digest,
  revision: revisionSchema
});
export const backupPayloadSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal("private-recipe-editor-backup"),
  fixtureSha256: digest,
  recipes: z.array(recipeStateSchema).max(editorLimits.recipes),
  revisions: z.array(revisionRowSchema).max(editorLimits.revisions)
});
export const backupSchema = z.strictObject({ payload: backupPayloadSchema, sha256: digest });
export type PrivateBackup = z.infer<typeof backupSchema>;
export const casSchema = z.strictObject({ revisionId: uuid, contentSha256: digest });
export const saveRequestSchema = z.strictObject({
  recipeId: z.string().min(1).max(256),
  expected: casSchema,
  form: formSchema
});
export const restoreRequestSchema = z.strictObject({
  recipeId: z.string().min(1).max(256),
  expected: casSchema,
  historicalRevisionId: uuid
});
export const simulateRequestSchema = z.strictObject({
  recipeId: z.string().min(1).max(256),
  expected: casSchema
});
export const createRequestSchema = z.strictObject({ locale: localeSchema, title: text.min(1) });
export const errorResponseSchema = z.strictObject({ message: z.string(), issues });
export const revisionResponseSchema = z.strictObject({
  revision: revisionSchema,
  state: recipeStateSchema,
  blockers: issues
});
export const overviewSchema = z.strictObject({
  recipes: z.array(z.strictObject({
    id: z.string(), locale: localeSchema, title: z.string(), description: z.string().nullable(),
    categoryNames: z.array(z.string()),
    hero: z.strictObject({ path: z.string(), alt: z.string().nullable() }).nullable(),
    currentRevisionId: uuid,
    draft: z.boolean(),
    simulated: z.boolean()
  })).max(editorLimits.recipes),
  categories: z.array(z.strictObject({ identity: z.string(), locale: localeSchema, name: z.string() })),
  notice: z.literal(simulationNotice)
});
export const historyResponseSchema = z.strictObject({
  revisions: z.array(revisionSchema).max(editorLimits.historyMax),
  nextCursor: z.string().nullable()
});
