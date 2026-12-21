import { describe, expect, it } from "vitest";
import { GraphLookup, type CanonicalGraph, type CanonicalNode } from "@denotia/core";
import { serializeCanonicalNodeIR } from "./canonical-ir.js";

const location = {origin:"source" as const,documentId:"doc",relativePath:"model.yaml",path:"/"};
const node: CanonicalNode = {id:"concept:a",kind:"concept",layer:"ontological",label:"A",provenance:location};
const graph: CanonicalGraph = {
  schemaVersion:"2.0.0",workspaceId:"ir-test",ossieVersionsDetected:[],documents:[],diagnostics:[],
  nodes:[node],
  edges:[
    {id:"incoming",type:"EXTENDS",layer:"ontological",origin:"declared",source:"concept:b",target:node.id,provenance:location},
    {id:"unrelated",type:"EXTENDS",layer:"ontological",origin:"declared",source:"concept:b",target:"concept:c",provenance:location},
    {id:"outgoing",type:"EXTENDS",layer:"ontological",origin:"declared",source:node.id,target:"concept:d",provenance:location}
  ]
};

describe("canonical IR serialization", () => {
  it("uses the graph-scoped adjacency index and preserves incoming/outgoing edge order", () => {
    const serialized = serializeCanonicalNodeIR(GraphLookup.for(graph), node);
    const ir = JSON.parse(serialized) as {node:CanonicalNode;incomingEdges:{id:string}[];outgoingEdges:{id:string}[]};
    expect(ir.node).toEqual(node);
    expect(ir.incomingEdges.map(edge => edge.id)).toEqual(["incoming"]);
    expect(ir.outgoingEdges.map(edge => edge.id)).toEqual(["outgoing"]);
    expect(serialized).toContain('"incomingEdges"');
  });
});
