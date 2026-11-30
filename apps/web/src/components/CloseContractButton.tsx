import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ContractDTO } from "@ste/shared";
import { contractsApi } from "../lib/api";
import { useCan } from "../lib/auth";
import Button from "./ui/Button";
import ConfirmDialog from "./ui/ConfirmDialog";
import { FormError } from "./ui/Feedback";

// Clôture d'un contrat en un geste (fiche contrat, contrats terminés du
// tableau de bord). Même PATCH que le statut de l'onglet Termes, qui reste
// le chemin pour rouvrir.

export default function CloseContractButton({
  contract,
  className,
}: {
  contract: Pick<ContractDTO, "id" | "code" | "status">;
  className?: string;
}) {
  const can = useCan();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const close = useMutation({
    mutationFn: () => contractsApi.update(contract.id, { status: "CLOSED" }),
    onSuccess: () => {
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["contracts"] });
      // La file du parc écarte les camions d'un contrat clôturé.
      qc.invalidateQueries({ queryKey: ["trucks"] });
    },
  });

  if (contract.status !== "OPEN" || !can("contracts.edit")) return null;
  return (
    <>
      <Button
        size="sm"
        className={className}
        onClick={() => {
          close.reset();
          setOpen(true);
        }}
      >
        Clôturer
      </Button>
      <ConfirmDialog
        open={open}
        title={`Clôturer le contrat ${contract.code} ?`}
        confirmLabel="Clôturer"
        tone="primary"
        pending={close.isPending}
        pendingLabel="Clôture…"
        onConfirm={() => close.mutate()}
        onCancel={() => setOpen(false)}
      >
        Le contrat passe en lecture seule : plus de réception, de relevé ni de dépense sur lui.
        Il se rouvre depuis l'onglet Termes de sa fiche.
        {close.isError && (
          <div className="mt-3">
            <FormError>{close.error.message}</FormError>
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
