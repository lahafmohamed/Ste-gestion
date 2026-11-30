import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import Button from "./Button";

// Remplace window.confirm : lisible sur tablette (boutons ≥44px), Échap,
// voile cliquable. Les callbacks portent la même logique qu'avant — seul
// l'habillage change.
//
// <dialog> natif ouvert par showModal() : la boîte passe dans la couche du
// dessus (top layer), au-dessus de tout — aucun ancêtre transformé, sticky ou
// en overflow ne peut la rogner ni la passer sous l'en-tête. Le navigateur
// rend la page inerte, garde le focus dans la boîte, gère Échap et le geste
// retour, puis rend le focus au bouton qui l'a ouverte.

// Fermeture au clic sur le voile : `closedby="any"` (Chrome, Edge, Firefox).
// Ailleurs (Safari), repli au pointeur juste en dessous.
const NATIVE_LIGHT_DISMISS =
  typeof HTMLDialogElement !== "undefined" && "closedBy" in HTMLDialogElement.prototype;

type Props = {
  open: boolean;
  title: string;
  /** Corps du message — dire ce qui sera perdu. */
  children?: ReactNode;
  confirmLabel: string;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /**
   * danger (défaut) : suppression, perte de données — bouton rouge.
   * primary : changement réversible mais large (droits d'un rôle…) — bouton teck.
   */
  tone?: "danger" | "primary";
  /** Libellé du bouton pendant l'envoi (défaut : « Suppression… » / « Enregistrement… »). */
  pendingLabel?: string;
};

/** Le pointeur est-il hors de la boîte ? (le voile a la boîte pour cible) */
function outside(e: React.PointerEvent<HTMLDialogElement>): boolean {
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

export default function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  pending = false,
  onConfirm,
  onCancel,
  tone = "danger",
  pendingLabel,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  // onCancel est recréé à chaque rendu chez l'hôte : les écouteurs natifs le
  // lisent par ref plutôt que de se réabonner.
  const onCancelRef = useRef(onCancel);
  const openRef = useRef(open);
  const openerRef = useRef<HTMLElement | null>(null);
  const pressedOutside = useRef(false);

  useEffect(() => {
    onCancelRef.current = onCancel;
  });

  // La prop `open` pilote la boîte. Garde `el.open` : en StrictMode l'effet
  // passe deux fois, et un second showModal() lèverait InvalidStateError.
  useEffect(() => {
    openRef.current = open;
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      openerRef.current = document.activeElement as HTMLElement | null;
      el.showModal();
      // Focus sur « Annuler », le choix sans risque (autoFocus de React ne
      // joue qu'au montage, pas à l'ouverture).
      cancelBtnRef.current?.focus();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    // Échap, geste retour, clic sur le voile : la demande de fermeture passe
    // par l'hôte, qui repasse `open` à false.
    const onCancelEvt = (e: Event) => {
      e.preventDefault();
      onCancelRef.current();
    };
    // Filet : un second Échap sans geste entre-temps ferme la boîte sans
    // `cancel` annulable. Fermée par le navigateur alors que l'hôte la croit
    // ouverte → on le prévient.
    const onClose = () => {
      if (openRef.current) onCancelRef.current();
    };
    el.addEventListener("cancel", onCancelEvt);
    el.addEventListener("close", onClose);
    return () => {
      el.removeEventListener("cancel", onCancelEvt);
      el.removeEventListener("close", onClose);
    };
  }, []);

  // Hôte qui démonte la boîte encore ouverte (ligne supprimée, fiche quittée) :
  // close() ne passe pas, le navigateur ne rend donc pas le focus — on le rend
  // au bouton d'origine s'il existe encore. Pas de close() ici : en StrictMode
  // le démontage simulé déclencherait `close`, donc onCancel.
  useEffect(
    () => () => {
      if (openRef.current && openerRef.current?.isConnected) {
        openerRef.current.focus({ preventScroll: true });
      }
    },
    []
  );

  const busyLabel = pendingLabel ?? (tone === "danger" ? "Suppression…" : "Enregistrement…");

  // Portail vers <body> : fermée, la boîte reste dans le DOM ; posée chez
  // l'hôte, elle compterait parmi les enfants d'un space-y-*, divide-y,
  // last:… (marges et filets parasites), voire dans un <tbody>. La couche du
  // dessus rend sa position dans le DOM indifférente, et les événements React
  // remontent toujours par l'arbre des composants.
  return createPortal(
    <dialog
      ref={dialogRef}
      // Confirmation qui interrompt : alertdialog (rôle permis sur <dialog>).
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={children ? bodyId : undefined}
      {...({ closedby: "any" } as Record<string, string>)}
      onPointerDown={NATIVE_LIGHT_DISMISS ? undefined : (e) => (pressedOutside.current = outside(e))}
      // Appui ET relâché hors de la boîte : une sélection de texte qui finit
      // sur le voile ne ferme rien.
      onPointerUp={
        NATIVE_LIGHT_DISMISS
          ? undefined
          : (e) => {
              if (pressedOutside.current && outside(e)) onCancelRef.current();
              pressedOutside.current = false;
            }
      }
      // Téléphone : feuille posée en bas (mt-auto), au plus près du pouce ;
      // à partir de sm, centrée. Pas de flex/grid sur le <dialog> lui-même :
      // un display posé sans condition l'afficherait fermé.
      // Voile opaque seul, sans flou (règle Atelier : pas de backdrop-blur).
      className="mx-auto mb-[max(1rem,env(safe-area-inset-bottom))] mt-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-brand-900 shadow-dialog backdrop:bg-brand-950/50 motion-safe:animate-pop-in motion-safe:backdrop:animate-fade-in sm:my-auto"
    >
      {/* Titre de niveau 1 : premier titre dans la portée d'une boîte modale. */}
      <h1 id={titleId} className="text-base font-semibold text-brand-900">
        {title}
      </h1>
      {children && (
        <div id={bodyId} className="mt-1.5 text-pretty text-sm text-brand-600">
          {children}
        </div>
      )}
      {/* Téléphone : boutons pleine largeur empilés, « Annuler » en bas (le
          geste sans risque reste au plus près du pouce, comme une feuille
          d'actions) ; à partir de sm, côte à côte à droite. */}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button ref={cancelBtnRef} onClick={onCancel} className="w-full sm:w-auto">
          Annuler
        </Button>
        <Button
          variant={tone}
          onClick={onConfirm}
          disabled={pending}
          className="w-full sm:w-auto"
        >
          {pending ? busyLabel : confirmLabel}
        </Button>
      </div>
    </dialog>,
    document.body
  );
}
