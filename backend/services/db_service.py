import os
import threading
from typing import Optional
from pymongo import MongoClient

_client_lock = threading.Lock()
_clients: dict[str, MongoClient] = {}


def get_mongo_database(mongo_uri: Optional[str] = None, db_name: Optional[str] = None):
    """Return a shared MongoDB database handle reusing one MongoClient per URI."""
    uri = (mongo_uri or os.getenv("MONGODB_URI", "mongodb://localhost:27017/")).strip()
    name = (db_name or os.getenv("MONGODB_DB", "ai_campus")).strip()
    with _client_lock:
        client = _clients.get(uri)
        if client is None:
            client = MongoClient(uri, serverSelectionTimeoutMS=3000)
            _clients[uri] = client
    return client[name]
