import { PageHead } from '../components/ui';

// Placeholder pages: each says what the agent behind it will do.
const PAGES: Record<string, { title: string; text: string; step: string }> = {
  pronostics: {
    title: 'Pronostics',
    text: "Probabilités de victoire et de podium pour chaque course, calculées par un modèle de tir balle par balle, un modèle de ski et une simulation de Monte-Carlo. Un petit modèle de langue open source les explique en français, et un agent vérificateur contrôle chaque chiffre.",
    step: 'V1',
  },
  'et-si': {
    title: 'Et si… ?',
    text: "Choisissez une course passée et changez l'histoire : « et si elle n'avait pas raté sa dernière balle ? ». La simulation relance la course et donne le classement alternatif.",
    step: 'V1',
  },
  athletes: {
    title: 'Athlètes',
    text: "Fiches et débriefs par athlète : rythme de tir, temps au pas de tir, vitesse à ski, comparaison avec les rivales et rivaux, notes par dimension.",
    step: 'V2',
  },
  chat: {
    title: 'Chat',
    text: "Posez vos questions en français. Un modèle qui tourne dans votre navigateur, sans serveur, comprend la question et l'oriente vers le bon agent.",
    step: 'V3',
  },
  'sous-le-capot': {
    title: 'Sous le capot',
    text: "L'architecture en agents, le déroulé d'un appel, les évaluations (calibration des pronostics, taux d'hallucination, précision de l'extraction), la latence et le coût : 0 €.",
    step: 'V3',
  },
};

export function Soon({ page }: { page: string }) {
  const p = PAGES[page];
  return (
    <div className="stack">
      <PageHead title={p.title} note={`prévu pour la ${p.step}`} />
      <p className="lede">{p.text}</p>
    </div>
  );
}
