import { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

let cached; // un seul appel par chargement de page

/** Bouton flottant « Écrire sur WhatsApp ». Masqué tant que l'admin n'a pas renseigné le numéro. */
export function WhatsAppButton({ message = "Bonjour ẸrùMi, ", className }) {
  const [number, setNumber] = useState(cached || "");

  useEffect(() => {
    if (cached !== undefined) return;
    api.get("/public/contact")
      .then(({ data }) => { cached = data?.whatsapp || ""; setNumber(cached); })
      .catch(() => { cached = ""; });
  }, []);

  if (!number) return null;
  return (
    <a
      href={`https://wa.me/${number}?text=${encodeURIComponent(message)}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Nous écrire sur WhatsApp"
      title="Nous écrire sur WhatsApp"
      data-testid="whatsapp-btn"
      className={cn(
        "fixed right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#25D366]/40",
        className,
      )}
    >
      <MessageCircle className="h-7 w-7" strokeWidth={2.2} />
    </a>
  );
}
