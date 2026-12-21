import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { ErrorObject, ValidateFunction } from "ajv";

let ajv: Ajv2020 | null = null;

export function validateAgainstSchema(
  schema: Record<string, unknown>,
  data: unknown
): ErrorObject[] {
  if (!ajv) {
    ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: true });
    addFormats(ajv);
  }
  const key = typeof schema["$id"] === "string" ? schema["$id"] : undefined;
  const existing = key ? ajv.getSchema(key) : undefined;
  const validate: ValidateFunction = existing ?? ajv.compile(schema);
  return validate(data) ? [] : [...(validate.errors ?? [])];
}
