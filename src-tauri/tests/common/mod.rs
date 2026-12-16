#![allow(dead_code)]

use ccct_lib::catalog::Catalog;
use ccct_lib::database;
use ccct_lib::paths::{resolve_paths, ResolveOptions, WorkspacePaths};
use ccct_lib::services::profile_service;
use rusqlite::Connection;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

pub struct Ctx {
    pub tmp: TempDir,
    pub home: PathBuf,
    pub project: PathBuf,
    pub managed: PathBuf,
    pub paths: WorkspacePaths,
    pub conn: Connection,
    pub catalog: Catalog,
}

impl Ctx {
    pub fn new() -> Self {
        Self::new_with(|_| {})
    }

    pub fn new_with(before_init: impl FnOnce(&WorkspacePaths)) -> Self {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path().to_path_buf();
        let home = root.join("home");
        let project = root.join("project");
        let managed = root.join("managed");
        fs::create_dir_all(&home).unwrap();
        fs::create_dir_all(&project).unwrap();
        fs::create_dir_all(&managed).unwrap();
        let opts = ResolveOptions {
            home: Some(home.clone()),
            project: Some(project.clone()),
            managed_dir: Some(managed.clone()),
            ..Default::default()
        };
        let paths = resolve_paths(&opts);
        before_init(&paths);
        let conn = database::open(&paths.db_file()).unwrap();
        let catalog = Catalog::load();
        profile_service::initialize_store(&conn, &paths, &catalog).unwrap();
        Self { tmp, home, project, managed, paths, conn, catalog }
    }

    pub fn reopen(&self) -> Connection {
        let conn = database::open(&self.paths.db_file()).unwrap();
        profile_service::initialize_store(&conn, &self.paths, &self.catalog).unwrap();
        conn
    }
}

pub fn write_json(file: &Path, data: &Value) {
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(file, serde_json::to_string_pretty(data).unwrap() + "\n").unwrap();
}

pub fn read_json(file: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap()
}
