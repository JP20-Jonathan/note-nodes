import { Component } from "react";

// Si algo falla al dibujar la pantalla, React desmonta todo y queda una
// página en blanco sin explicación. Esto atrapa ese error y muestra un
// mensaje con un botón para recargar. Los datos no corren riesgo: viven en
// la base de datos, no en la pantalla que falló.
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error("Error al dibujar la app:", error, info && info.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="pnd-app center-screen">
        <div className="pnd-modal" style={{ position: "static" }}>
          <h3 style={{ margin: 0, fontSize: 18 }}>Algo falló al mostrar la app</h3>
          <p className="pnd-sub">Tus pendientes están a salvo en la base de datos — esto es solo un error de pantalla. Recarga para continuar.</p>
          <p className="cap-note" style={{ wordBreak: "break-word" }}>{String(this.state.error && this.state.error.message ? this.state.error.message : this.state.error)}</p>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Recargar</button>
          </div>
        </div>
      </div>
    );
  }
}
