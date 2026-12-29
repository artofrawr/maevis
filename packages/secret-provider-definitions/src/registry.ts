import { makeSecretProviderDefinitionRegistry } from "@maevis/secret-provider-core/shared/definition";
import * as OnePassword from "@maevis/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
