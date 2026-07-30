"""Multi-task LSTM for airport daily maximum temperature prediction."""

from __future__ import annotations

import torch
from torch import nn


class MultiTaskTemperatureLSTM(nn.Module):
    def __init__(
        self,
        input_size: int,
        context_size: int,
        hidden_size: int = 64,
        num_layers: int = 1,
        dropout: float = 0.1,
        curve_horizons: int = 6,
    ) -> None:
        super().__init__()
        recurrent_dropout = dropout if num_layers > 1 else 0.0
        self.encoder = nn.LSTM(
            input_size=input_size,
            hidden_size=hidden_size,
            num_layers=num_layers,
            batch_first=True,
            dropout=recurrent_dropout,
        )
        self.shared = nn.Sequential(
            nn.Linear(hidden_size + context_size, hidden_size),
            nn.ReLU(),
            nn.Dropout(dropout),
        )
        self.remaining_rise_head = nn.Sequential(
            nn.Linear(hidden_size, 1),
            nn.Softplus(),
        )
        self.curve_delta_head = nn.Linear(hidden_size, curve_horizons)
        self.new_high_head = nn.Linear(hidden_size, 1)

    def forward(
        self, inputs: torch.Tensor, context: torch.Tensor
    ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        _, (hidden, _) = self.encoder(inputs)
        representation = self.shared(
            torch.cat([hidden[-1], context], dim=-1)
        )
        remaining_rise = self.remaining_rise_head(representation).squeeze(-1)
        curve_delta = self.curve_delta_head(representation)
        new_high_logit = self.new_high_head(representation).squeeze(-1)
        return remaining_rise, curve_delta, new_high_logit
