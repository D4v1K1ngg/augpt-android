// O llama.cpp nativo não existe no Node: os testes não geram texto.
export const initLlama = async () => { throw new Error('sem llama.cpp nos testes'); };
export const releaseAllLlama = async () => {};
