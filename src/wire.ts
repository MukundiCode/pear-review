import { connect, type Socket } from "node:net";

// One bounded JSON line per connection. Socket lives in a private 0700 directory.
export function receive(socket: Socket): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = "";
    socket.setEncoding("utf8");
    socket.on("error", reject);
    socket.on("close", () =>
      reject(Error("Pi disconnected. Requests are not replayed.")),
    );
    socket.on("data", (part) => {
      data += part;
      if (data.length > 1024 * 1024) {
        reject(Error("Pear message too large"));
        socket.destroy();
        return;
      }
      const end = data.indexOf("\n");
      if (end < 0) return;
      socket.removeAllListeners("data");
      try {
        resolve(JSON.parse(data.slice(0, end)));
      } catch (e) {
        reject(e);
      }
    });
  });
}
// Only an explicit pre-dispatch refusal is safe to retry as the same draft.
export class NotDispatched extends Error {}
export async function request(path: string, message: object) {
  const socket = connect(path);
  try {
    const response = receive(socket);
    socket.write(JSON.stringify(message) + "\n");
    const result = await response;
    if (result.error)
      throw result.notDispatched
        ? new NotDispatched(result.error)
        : Error(result.error);
    return result;
  } finally {
    socket.destroy();
  }
}
