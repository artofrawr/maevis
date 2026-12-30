import * as Option from "effect/Option";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

/**
 * `HttpServerRequest.toURL` that honors `X-Forwarded-Proto: https`, which the relay's in-process
 * connections set: OAuth and DPoP compare against the https address the client used.
 */
export const requestUrl = (request: HttpServerRequest.HttpServerRequest): Option.Option<URL> =>
  HttpServerRequest.toURL(
    request.headers["x-forwarded-proto"] === "https" && request.protocol !== "https"
      ? request.modify({ protocol: "https" })
      : request,
  );
