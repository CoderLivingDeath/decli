```json
{
    "version":"0.0.1",
    "author":"Who",
    "decription": "what",
    "variables": 
    {
        "simpleVar": 1 // сохраняется $simpleVar
    },
    "commands":
    {
        "example": 
        {
            "script": "path/to/script::function", // сохраняется $script

            "validation": "path/to/script::function or $script::function", // валидация парсинга команд.
            "args": 
            {
                "example": 
                {
                    "type": "int",
                    "description": "arg for example",
                    "validation": "path/to/script::function or $script::function" // валидация аргумента
                }
            },
            "options":
            {
                "example": {
                    "short": "-e",
                    "expand": "--example",
                    "validation": "path/to/script::function or $script::function" // валидация опции
                },
            } 
        }
    },
    "extentions" :{
        "help":
        {
            "script": "path/to/script::function"
        },
        "log":
        {
            "script": "path/to/script::function"
        },
        "verbose":
        {
            "script": "path/to/script::function"
        }
    }
}
```