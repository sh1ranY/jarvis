// Optional local embedding. Install node-llama-cpp, then point
// JARVIS_EMBED_MODEL at a GGUF file or a Hugging Face URI.
export const MODEL='hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf';
// Qwen3-Embedding puts an instruction before queries and leaves documents as they are.
export const asQuery=q=>'Instruct: Retrieve relevant documents for the given query\nQuery: '+q;

export async function embedder(uri=process.env.JARVIS_EMBED_MODEL||MODEL) {
  const {getLlama,resolveModelFile,LlamaLogLevel}=await import(process.env.JARVIS_LLAMA||'node-llama-cpp');
  const llama=await getLlama({logLevel:LlamaLogLevel.error});
  const model=await llama.loadModel({modelPath:uri.startsWith('hf:')?await resolveModelFile(uri):uri});
  const context=await model.createEmbeddingContext({contextSize:2048});
  const one=async text=>Float32Array.from((await context.getEmbeddingFor(text)).vector);
  return {document:one,query:q=>one(asQuery(q)),dispose:async()=>{await context.dispose();await model.dispose();await llama.dispose();}};
}
