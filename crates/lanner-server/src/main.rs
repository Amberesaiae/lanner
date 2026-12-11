use std::sync::Arc;
use lanner_server::audit::SqliteStore;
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
    let clock = system_clock();
    let intake = match lanner_server::intake::from_env(clock.clone()) {
        Ok(i) => i,
        Err(e) => {
            eprintln!("lanner-server: {e}");
            std::process::exit(2);
        }
    };
    println!("{}", serde_json::json!({ "event": "intake", "enabled": intake.is_some() }));
    let store = match &cfg.db {
        Some(path) => SqliteStore::open(path),
        None => SqliteStore::open_in_memory(),
    };
    let store = Arc::new(store.unwrap_or_else(|e| {
        eprintln!("lanner-server: cannot open the database: {e}");
        std::process::exit(1);
    }));
    println!("{}", serde_json::json!({ "event": "store", "db": cfg.db.as_deref().unwrap_or(":memory:") }));
    let app = routes::app_with_intake(&cfg, store, clock, intake);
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
