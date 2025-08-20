import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const PORT = process.env.PORT || 8337;
const TARGET_HOST = process.env.AMP_URL || "https://ampcode.com";
const LOGS_DIR = "./logs";

await mkdir(LOGS_DIR, { recursive: true });

let requestCounter = 0;

Bun.serve({
  port: PORT,
  async fetch(req) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const requestId = `${timestamp}_${++requestCounter}`;
    const url = new URL(req.url);
    const targetUrl = TARGET_HOST + url.pathname + url.search;
    
    const logData: any = {
      requestId,
      timestamp: new Date().toISOString(),
      method: req.method,
      url: req.url,
      targetUrl,
      headers: Object.fromEntries(req.headers.entries()),
    };
    
    let body: any = null;
    const contentType = req.headers.get("content-type");
    
    if (req.method !== "GET" && req.method !== "HEAD") {
      if (contentType?.includes("application/json")) {
        try {
          body = await req.json();
          logData.requestBody = body;
        } catch {
          body = await req.text();
          logData.requestBody = body;
        }
      } else if (contentType?.includes("multipart/form-data")) {
        body = await req.formData();
        logData.requestBody = Object.fromEntries(body.entries());
      } else {
        body = await req.text();
        logData.requestBody = body;
      }
    }
    
    console.log(`[${requestId}] ${req.method} ${targetUrl}`);
    
    const headers = new Headers(req.headers);
    headers.delete("host");
    
    const proxyResponse = await fetch(targetUrl, {
      method: req.method,
      headers: headers,
      body: body ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
      redirect: "manual",
    });
    
    let responseBody: any;
    let responseToReturn: Uint8Array | string;
    const responseContentType = proxyResponse.headers.get("content-type");
    
    const isBinary = responseContentType && (
      responseContentType.includes("image/") ||
      responseContentType.includes("video/") ||
      responseContentType.includes("audio/") ||
      responseContentType.includes("application/octet-stream") ||
      responseContentType.includes("application/pdf") ||
      responseContentType.includes("application/zip")
    );
    
    if (isBinary) {
      const arrayBuffer = await proxyResponse.arrayBuffer();
      responseToReturn = new Uint8Array(arrayBuffer);
      logData.responseBody = `[Binary data: ${arrayBuffer.byteLength} bytes]`;
      logData.responseBinarySize = arrayBuffer.byteLength;
    } else if (responseContentType?.includes("application/json")) {
      const responseText = await proxyResponse.text();
      responseToReturn = responseText;
      try {
        responseBody = JSON.parse(responseText);
        logData.responseBody = responseBody;
      } catch (e) {
        logData.responseBody = responseText;
        logData.responseParseError = "Failed to parse as JSON";
      }
    } else {
      responseBody = await proxyResponse.text();
      responseToReturn = responseBody;
      logData.responseBody = responseBody;
    }
    
    logData.responseStatus = proxyResponse.status;
    logData.responseStatusText = proxyResponse.statusText;
    logData.responseHeaders = Object.fromEntries(proxyResponse.headers.entries());
    
    const logPath = join(LOGS_DIR, `${requestId}.json`);
    await Bun.write(logPath, JSON.stringify(logData, null, 2));
    console.log(`[${requestId}] Saved to ${logPath} (${proxyResponse.status})`);
    
    const responseHeaders = new Headers(proxyResponse.headers);
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    
    return new Response(responseToReturn, {
      status: proxyResponse.status,
      statusText: proxyResponse.statusText,
      headers: responseHeaders,
    });
  },
});

console.log(`Proxy server running on port ${PORT}`);
console.log(`Forwarding requests to ${TARGET_HOST}`);
console.log(`Saving logs to ${LOGS_DIR}/`);