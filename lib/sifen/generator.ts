import xmlgen from "facturacionelectronicapy-xmlgen"

/** La biblioteca que arma el XML. Es CommonJS: según quién la cargue, el objeto útil queda en `default`. */
export const generator = ((xmlgen as unknown as { default?: typeof xmlgen }).default ?? xmlgen) as typeof xmlgen
