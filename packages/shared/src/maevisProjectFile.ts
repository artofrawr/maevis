import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  MaevisProjectFile,
  MAEVIS_PROJECT_FILE_SCHEMA_URL,
} from "@maevis/contracts/maevisProjectFile";

import { fromLenientJson } from "./schemaJson.ts";

export const MaevisProjectFileFromJson = fromLenientJson(MaevisProjectFile);

const decodeMaevisProjectFile = Schema.decodeExit(MaevisProjectFileFromJson);

export function parseMaevisProjectFile(contents: string): MaevisProjectFile | null {
  const decoded = decodeMaevisProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildMaevisProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(MaevisProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: MAEVIS_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
