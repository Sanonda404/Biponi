from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker, DeclarativeBase

from src.core.config import get_config

config = get_config()
DATABASE_URL = config.get_database_url()


def engine_options(database_url: str) -> dict:
    """Keyword arguments for create_engine() for this database URL."""
    options: dict = {"pool_pre_ping": True}
    if make_url(database_url).get_dialect().driver == "psycopg":
        # psycopg 3 turns a query into a server-side prepared statement after it runs
        # 5 times on one connection. Supabase's transaction pooler (port 6543) hands each
        # transaction a different server connection and does not support that, which
        # surfaces as "prepared statement ... does not exist". Disabling it is harmless on
        # direct and session-pooler connections.
        options["connect_args"] = {"prepare_threshold": None}
    return options


engine = create_engine(DATABASE_URL, **engine_options(DATABASE_URL))

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False
)


class Base(DeclarativeBase):
    """The single declarative base shared by every model in src.models."""
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
