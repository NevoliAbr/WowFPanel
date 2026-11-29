FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY predict.py ./

# Corre el bucle de predicciones (una al arrancar, luego cada hora :10)
CMD ["python", "predict.py"]
