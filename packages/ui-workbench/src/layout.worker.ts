// The standalone ELK engine installs its native worker message dispatcher on self.
// Importing the Node-oriented elk.bundled fake Worker here fails inside a real WorkerGlobalScope.
import "elkjs/lib/elk-worker.min.js";
import { MAX_NODES,MAX_EDGES } from "./graph-limits.js";

const dispatch = self.onmessage;
self.onmessage = (event:MessageEvent) => {
  const {cmd,id,graph} = event.data;
  if (cmd === "layout" && (!Array.isArray(graph?.children) || graph.children.length > MAX_NODES ||
      !Array.isArray(graph.edges) || graph.edges.length > MAX_EDGES)) {
    self.postMessage({id,error:{message:"Layout exceeds the visible graph budget."}});
    return;
  }
  dispatch?.call(self,event);
};
