import { useEffect, useState } from "react";
import { todayInMedellin } from "../data/dateUtils.js";

// "Hoy" en hora de Medellín, que se actualiza solo. Antes se calculaba una
// única vez al abrir la app: si la pestaña quedaba abierta de un día para
// otro, atrasados, "esta semana" y los vencimientos seguían mostrando el día
// anterior hasta recargar. Se revisa cada minuto y al volver a la pestaña;
// el estado solo cambia (y la app solo se redibuja) cuando cambia el día.
export function useToday() {
  const [today, setToday] = useState(todayInMedellin);
  useEffect(() => {
    function check() {
      setToday((prev) => {
        const now = todayInMedellin();
        return now.year === prev.year && now.month === prev.month && now.day === prev.day ? prev : now;
      });
    }
    const id = setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);
  return today;
}
