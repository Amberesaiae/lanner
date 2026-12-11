use lanner_server::audit::MemoryAuditStore;
use lanner_server::config::Config;
use lanner_server::{routes, system_clock};

#[tokio::main]
async fn main() {
    let cfg = match Config::from_env() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("lanner-server: {e}");
            std::process::exit(2);
        }
    };
    let app = routes::app(&cfg, MemoryAuditStore::default(), system_clock());
    let listener = match tokio::net::TcpListener::bind(cfg.bind).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("lanner-server: cannot bind {}: {e}", cfg.bind);
            std::process::exit(1);
        }
    };
    println!(
        "{}",
        serde_json::json!({ "event": "listening", "bind": cfg.bind.to_string() })
    );
    let served = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await;
    if let Err(e) = served {
        eprintln!("lanner-server: {e}");
        std::process::exit(1);
    }
}

async fn shutdown() {
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        .expect("SIGTERM handler");
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = term.recv() => {}
    }
}
