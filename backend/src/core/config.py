import os
from dotenv import load_dotenv

class Config:
    def __init__(self):
        load_dotenv()
        self.DATABASE_URL = os.getenv("DATABASE_URL")
        if not self.DATABASE_URL:
            raise ValueError("DATABASE_URL is not set in the environment variables.")
    
    def get_database_url(self) -> str:
        return self.DATABASE_URL