import { amberPill, greenPill, outlinePill } from "../../components/portal/styles";

/** Estado de una promoción. Vencida solo si seguía activa: una pausada se muestra como pausada. */
export default function PromotionStatus({ promotion }: { promotion: { active: boolean; expiresAt: string } }) {
  if (!promotion.active) return <span className={outlinePill}>Pausada</span>;
  if (new Date(promotion.expiresAt) < new Date()) return <span className={amberPill}>Vencida</span>;
  return <span className={greenPill}>Activa</span>;
}
