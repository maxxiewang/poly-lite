"""Future PyTorch model boundary.

The intended first model is a small single-airport LSTM encoder with:
- a primary head for remaining rise to the local-day maximum temperature;
- an auxiliary head for the next 1-6 hourly temperatures.
"""

