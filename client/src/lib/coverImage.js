// Direção de arte unificada: peça central luminosa sobre fundo escuro em gradiente,
// com profundidade e reflexo suave — mesma linguagem visual em toda categoria, só muda
// o objeto/cor de destaque, pra não parecer um mosaico de estilos diferentes.
//
// Usada em dois lugares: aqui (fallback via Pollinations.ai, gerado na hora) e em
// scripts/generate-covers.js (capas definitivas geradas uma vez via Gemini e salvas em
// client/public/covers/ — ver CourseCover.jsx, que tenta o arquivo estático primeiro).
// Direção de arte isométrica: veio das capas que o cliente trouxe (cubos translúcidos
// interligados, néon azul/roxo com dourado, fundo navy com trilhas de circuito). Aquelas
// artes eram infográficos legendados em formato retrato — não cabiam no layout, e recriá-las
// a partir da própria imagem fazia o modelo reproduzir as legendas. Descrever o estilo em
// texto mantém a mesma linguagem visual sem herdar o texto embutido.
export const ART_DIRECTION = 'isometric 3D illustration, glowing translucent geometric blocks with neon edges, electric blue and violet with warm gold accents, dark navy background with faint circuit-board traces, soft volumetric glow, clean uncluttered composition with generous empty space, a few hero objects only, decorative cover art (not an infographic, not a diagram, no charts), absolutely no text, no words, no letters, no numbers, no labels, no captions, no logos, no watermark';

export const CATEGORY_PROMPTS = {
  'Fundamentos': `three glowing translucent cubes linked in a chain by beams of light, floating over a faint network of connected nodes, ${ART_DIRECTION}`,
  'Segurança': `a translucent glowing cube holding a golden key inside, sealed by a luminous padlock, floating over a faint node network, ${ART_DIRECTION}`,
  'DeFi': `glowing liquid light pouring between two floating isometric platforms connected by luminous arcs, ${ART_DIRECTION}`,
  'Tokens & Governança': `a few glowing translucent tokens orbiting a floating isometric pedestal, ${ART_DIRECTION}`,
  'Estabilidade & Risco': `a luminous balance scale resting in perfect equilibrium on a floating isometric platform, ${ART_DIRECTION}`,
  'Riscos & Golpes': `a translucent shield with a single amber warning glow at its center, floating over a faint node network, ${ART_DIRECTION}`,
  'Bitcoin': `a glowing golden bitcoin coin floating above a small cluster of isometric server blocks linked by light, ${ART_DIRECTION}`,
  // "candlestick" sozinho faz o modelo desenhar velas de cera — descrever as barras do
  // gráfico explicitamente é o que traz o gráfico financeiro.
  'Trading': `a glowing financial bar chart of tall thin vertical price bars at different heights forming an upward trend, standing on a floating isometric platform, ${ART_DIRECTION}`,
};

export function buildCoverPrompt(course) {
  const base = CATEGORY_PROMPTS[course.category] || `a glowing blue abstract shape representing ${course.category || course.title}, floating in dark space, ${ART_DIRECTION}`;
  return `${base}, no text, no words, no letters, no logo, no watermark`;
}

function stableSeed(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash % 100000;
}

// Fallback gerado na hora (grátis, sem chave) — usado quando não existe uma capa estática
// pré-gerada pra esse curso ainda (ver CourseCover.jsx).
export function courseCoverUrl(course, { width = 640, height = 360 } = {}) {
  const prompt = buildCoverPrompt(course);
  const seed = stableSeed(course.id);
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&seed=${seed}&nologo=true&enhance=true&model=flux`;
}

// Capa definitiva, gerada uma vez via Gemini, convertida pra WebP (mesma qualidade visual,
// ~1% do tamanho do PNG original — ver scripts/generate-covers.js) e commitada no repo.
export function staticCoverUrl(course) {
  return `/covers/${course.id}.webp`;
}
