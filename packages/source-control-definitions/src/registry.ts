import { makeSourceControlDefinitionRegistry } from "@maevis/source-control-core/shared/definition";
import * as GitHub from "@maevis/source-control-github/shared/definition";

export const builtInSourceControlDefinitions = makeSourceControlDefinitionRegistry([
  GitHub.definition,
]);
